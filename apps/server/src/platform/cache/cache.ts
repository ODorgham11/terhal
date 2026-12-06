import { logger } from "../logger/logger";
import { cache } from "../redis/connections";

// A read-through cache in the cache Redis, which may evict any key (allkeys-lru). It only ever saves Postgres a read:
// a missing key, an unreachable Redis or a value that doesn't parse just reads Postgres, as if there were no cache.
//
// Entries can depend on tags. A tag is a random string under its own key, and an entry remembers the tags' values when it
// was stored; deleting a tag's key (forget) makes every entry stored with it a miss. Entries and tags share one
// namespace: name tags "tag:…".
//
// Writes forget what they change twice: at once, and again after AGAIN_AFTER. A write inside a transaction forgets before
// it commits, so a read in between could store the old rows again. The second pass drops those: no transaction runs
// longer (Prisma's default timeout is 5 s, the pricing import's 30 s). Every entry also has a TTL, the backstop if both
// passes fail.

const PREFIX = "cache:";
const AGAIN_AFTER = 35_000;

const keyOf = (name: string) => `${PREFIX}${name}`;

interface Entry<T> {
  tags: (string | null)[];
  value: T;
}

const newTag = () => crypto.randomUUID();

// The tags' current values, giving any that are missing a fresh one (SET NX, so two readers agree on it).
const currentTags = async (tags: string[]) => {
  if (tags.length === 0) return [];
  const pipeline = cache.pipeline();
  for (const tag of tags) pipeline.set(keyOf(tag), newTag(), "NX");
  pipeline.mget(tags.map(keyOf));
  const results = await pipeline.exec();
  const last = results?.at(-1);
  if (!last || last[0]) throw last?.[0] ?? new Error("no reply");
  return last[1] as (string | null)[];
};

export const cached = async <T>(
  name: string,
  { ttl, tags = [] }: { ttl: number; tags?: string[] },
  load: () => Promise<T>,
): Promise<T> => {
  try {
    const [raw, ...current] = await cache.mget(keyOf(name), ...tags.map(keyOf));
    if (raw) {
      const entry = JSON.parse(raw) as Entry<T>;
      const fresh =
        entry.tags.length === tags.length &&
        entry.tags.every((value, index) => value !== null && value === current[index]);
      if (fresh) return entry.value;
    }
  } catch (error) {
    logger.warn({ err: error, name }, "couldn't read the cache");
    return load();
  }

  // The tags are read before loading: a forget while the load runs leaves this entry stale-tagged, so a miss.
  let tagValues: (string | null)[];
  try {
    tagValues = await currentTags(tags);
  } catch (error) {
    logger.warn({ err: error, name }, "couldn't read the cache's tags");
    return load();
  }

  const value = await load();
  const entry: Entry<T> = { tags: tagValues, value };
  cache.set(keyOf(name), JSON.stringify(entry), "EX", ttl).catch((error: unknown) => {
    logger.warn({ err: error, name }, "couldn't write the cache");
  });
  return value;
};

const drop = (names: string[]) =>
  cache.del(...names.map(keyOf)).catch((error: unknown) => {
    logger.warn({ err: error, names }, "couldn't forget cached values");
  });

// Entries or tags whose rows a write changed. Not awaited by callers that are inside a transaction any more than they
// need to be: it never throws.
export const forget = async (...names: string[]) => {
  if (names.length === 0) return;
  await drop(names);
  setTimeout(() => void drop(names), AGAIN_AFTER).unref();
};

// For tests: every cached value, not the queue's or the rate limiter's keys.
export const forgetEverything = async () => {
  let cursor = "0";
  do {
    const [next, keys] = await cache.scan(cursor, "MATCH", `${PREFIX}*`, "COUNT", 500);
    if (keys.length > 0) await cache.del(...keys);
    cursor = next;
  } while (cursor !== "0");
};
