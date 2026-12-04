import { env } from "../config/env";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../../../generated/prisma/client";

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
const globalForPrisma = globalThis as unknown as { prisma: PrismaClient | undefined };

export const prisma = globalForPrisma.prisma ?? new PrismaClient({ adapter });

if (env.NODE_ENV !== "production") {
  globalForPrisma.prisma = prisma;
}
