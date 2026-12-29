import type { Job } from "bullmq";
import { runGated } from "../../../platform/jobs/gate";
import { LICENSES_SIGNAL, alertExpiringLicenses, nextLicenseAlert } from "./license-alerts";
import { UPLOADS_SIGNAL, nextSweep, sweepVehicleImageUploads } from "./vehicle-images";

// The fleet's background jobs, run by the worker on a schedule and gated like the trips' (platform/jobs/gate.ts).
export const fleetJobs = {
  // Photo uploads that were never confirmed: their files and rows.
  "sweep-uploads": { every: 15 * 60_000 },
  // Licences about to expire: a notification for staff.
  "license-alerts": { every: 15 * 60_000 },
} as const;

export const processFleetJob = async (job: Job) => {
  if (!(job.name in fleetJobs)) throw new Error(`Unknown fleet job: ${job.name}`);
  if (job.name === "license-alerts") {
    await runGated({ job: job.name, signal: LICENSES_SIGNAL }, async () => {
      await alertExpiringLicenses();
      return nextLicenseAlert();
    });
    return;
  }
  await runGated({ job: job.name, signal: UPLOADS_SIGNAL }, async () => {
    await sweepVehicleImageUploads();
    return nextSweep();
  });
};
