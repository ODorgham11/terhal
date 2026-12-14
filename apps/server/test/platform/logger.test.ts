import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";

// In development the readable lines are written by pino-pretty in a worker thread. On Windows, a script that exited
// right after logging crashed (exit code 3221226505) and lost the last lines: the first admin's invite link, with no
// email key set. macOS and Linux get by on pino's own exit hook, so this guards the Windows runs.
describe("closeLogger", () => {
  it("writes every line before a script exits", () => {
    // Node itself with tsx's loader, as in storage.test.ts, so it runs on Windows too.
    const result = spawnSync(
      process.execPath,
      [
        "--import",
        "tsx",
        "-e",
        `import('./src/platform/logger/logger.ts').then(async ({ logger, closeLogger }) => {
          for (let i = 0; i < 500; i += 1) logger.info('line ' + i);
          await closeLogger();
          process.exit();
        })`,
      ],
      { env: { ...process.env, NODE_ENV: "development", LOG_LEVEL: "info" }, encoding: "utf8" },
    );
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("line 499");
  });
});
