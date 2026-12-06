import { env } from "../config/env";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../../../generated/prisma/client";
import { forget } from "../cache/cache";
import { MODEL_TAGS } from "../cache/tags";

// pg's defaults suit a database next door, not Neon's pooler in another city: 10 connections (analytics alone asks for
// 12 at once), idle ones closed after 10 seconds (so the next request pays a new TLS handshake), and no connect timeout
// (so a cold Neon can hang a request). DATABASE_URL is Neon's pooled URL, which takes far more than 20 clients. Idle
// connections to the pooler shouldn't stop Neon suspending; check it still does after a deploy.
const adapter = new PrismaPg({
  connectionString: env.DATABASE_URL,
  max: 20,
  idleTimeoutMillis: 2 * 60_000,
  connectionTimeoutMillis: 15_000,
});
const writes = new Set([
  "create",
  "createMany",
  "createManyAndReturn",
  "update",
  "updateMany",
  "updateManyAndReturn",
  "upsert",
  "delete",
  "deleteMany",
]);

// Cached sessions and lookups (platform/cache/tags.ts) are forgotten here, on any write to their models, rather than at
// each place that writes them, so none can be missed. Inside a transaction this runs before the commit; forget runs
// again after it.
//
// A query extension changes no argument or result type, so the client keeps PrismaClient's type: the extended type
// doesn't match Prisma.TransactionClient, which the modules pass transactions as.
const createClient = (): PrismaClient =>
  new PrismaClient({ adapter }).$extends({
    query: {
      $allModels: {
        async $allOperations({ model, operation, args, query }) {
          const result = await query(args);
          const tags = MODEL_TAGS[model];
          if (tags && writes.has(operation)) await forget(...tags);
          return result;
        },
      },
    },
  }) as unknown as PrismaClient;

const globalForPrisma = globalThis as unknown as { prisma: PrismaClient | undefined };

export const prisma = globalForPrisma.prisma ?? createClient();

if (env.NODE_ENV !== "production") {
  globalForPrisma.prisma = prisma;
}
