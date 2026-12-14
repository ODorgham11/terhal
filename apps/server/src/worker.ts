import { Worker, type Processor } from "bullmq";
import { processAnalyticsJob, scheduleAnalyticsJobs } from "./modules/analytics/index";
import { fleetJobs, processFleetJob } from "./modules/fleet/index";
import { notificationJobs, processNotificationJob } from "./modules/notifications/index";
import { processTripJob, tripJobs } from "./modules/trips/index";
import { processors } from "./platform/jobs/processors";
import { queues, type JobData, type QueueName } from "./platform/jobs/queues";
import { handleShutdown } from "./platform/lifecycle/shutdown";
import { logger } from "./platform/logger/logger";
import { createQueueConnection } from "./platform/redis/connections";

// The worker entry point, the worker container in deploy/compose.yml. No HTTP: it only pulls jobs off the queue Redis.
// One processor per queue.
const all: { [K in QueueName]: Processor<JobData[K]> } = {
  ...processors,
  trips: processTripJob,
  fleet: processFleetJob,
  analytics: processAnalyticsJob,
  notifications: processNotificationJob,
};

// Each queue's payload type is checked above; the Worker itself takes any.
const workers = (Object.entries(all) as [QueueName, Processor][]).map(([name, processor]) => {
  const worker = new Worker(name, processor, { connection: createQueueConnection() });

  worker.on("failed", (job, err) => {
    logger.error({ err, queue: name, jobId: job?.id }, "job failed");
  });

  return worker;
});

// A scheduled run leaves nothing behind once it's done: BullMQ keeps finished jobs by default, and the 5-second
// notification sweep alone adds about 17,000 a day to a queue Redis that never evicts. Failures are kept a week (age is
// in seconds) to look into, and at most 1,000, in case a sweep fails every 5 seconds.
const scheduled = {
  removeOnComplete: true,
  removeOnFail: { age: 7 * 24 * 60 * 60, count: 1000 },
};

// Repeatable jobs. The scheduler id is the job's name, so every start replaces the schedule instead of adding one.
await Promise.all([
  ...Object.entries(tripJobs).map(([name, { every }]) =>
    queues.trips.upsertJobScheduler(name, { every }, { name, data: {}, opts: scheduled }),
  ),
  ...Object.entries(fleetJobs).map(([name, { every }]) =>
    queues.fleet.upsertJobScheduler(name, { every }, { name, data: {}, opts: scheduled }),
  ),
  ...Object.entries(notificationJobs).map(([name, { every }]) =>
    queues.notifications.upsertJobScheduler(name, { every }, { name, data: {}, opts: scheduled }),
  ),
]);
// The monthly report, on a cron in Cairo time, and the cars' mileage reports.
await scheduleAnalyticsJobs(queues.analytics);

logger.info({ queues: workers.map((w) => w.name) }, "worker started");

// close() stops fetching new jobs and waits for the running ones. A job cut off by the deadline is retried by BullMQ, so
// every job must be idempotent. 55 seconds, inside the container's 60-second stop_grace_period.
handleShutdown(async () => {
  await Promise.all(workers.map((w) => w.close()));
}, 55_000);
