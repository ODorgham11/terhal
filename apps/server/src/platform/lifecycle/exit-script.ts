import { prisma } from "../db/prisma";
import { closeLogger } from "../logger/logger";

// How a seed or a one-off script ends: the app modules it imports open Redis connections that would keep the process
// waiting, so it exits, but only once the database is disconnected and every log line (an emailed link, in development)
// is written.
export const exitScript = async () => {
  await prisma.$disconnect();
  await closeLogger();
  process.exit();
};
