import { env } from "../config/env";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../../../generated/prisma/client";
import { forget } from "../cache/cache";
import { SESSION_TAGS } from "../cache/sessions";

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
  "update",
  "updateMany",
  "updateManyAndReturn",
  "upsert",
  "delete",
  "deleteMany",
]);

// Sessions are cached (platform/cache/sessions.ts). Any change to a session or to the account behind one (a sign out, a
// refresh, a revocation, a password, permission or status change) forgets that audience's cached sessions, here rather
// than at each place that writes them, so none can be missed. Inside a transaction this runs before the commit; forget
// runs again after it. New rows need nothing: a session is only cached once it's been read.
//
// A query extension changes no argument or result type, so the client keeps PrismaClient's type: the extended type
// doesn't match Prisma.TransactionClient, which the modules pass transactions as.
const createClient = (): PrismaClient =>
  new PrismaClient({ adapter }).$extends({
    query: {
      $allModels: {
        async $allOperations({ model, operation, args, query }) {
          const result = await query(args);
          const tag = SESSION_TAGS[model];
          if (tag && writes.has(operation)) await forget(tag);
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
