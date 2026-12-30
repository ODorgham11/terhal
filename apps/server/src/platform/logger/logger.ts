import { pino } from "pino";
import { env } from "../config/env";
import { currentContext } from "../context/request-context";

// Values that must never reach the logs, wherever they appear in a logged object (up to two levels down).
// Request bodies are never logged whole.
const secrets = [
  "password",
  "currentPassword",
  "newPassword",
  "passwordHash",
  "refreshToken",
  "accessToken",
  "token",
  "tokenHash",
  "totpSecret",
  "pendingTotpSecret",
  "secret",
  "code",
  "email",
  "phone",
  "secondPhone",
  "clientPhone",
  "clientSecondPhone",
];

// A Prisma validation error's message prints the query's arguments, which can hold an email, a phone number or a hash
// (redaction can't reach inside a message), so only its name and stack frames are kept.
const serializeError = (error: unknown) => {
  const serialized = pino.stdSerializers.err(error as Error);
  if (
    serialized.type === "PrismaClientValidationError" ||
    (error as Error | null)?.name === "PrismaClientValidationError"
  ) {
    const message = "Prisma validation failed (arguments left out of the logs).";
    return {
      ...serialized,
      message,
      stack: [message, ...serialized.stack.split("\n").filter((line) => /^\s+at /.test(line))].join(
        "\n",
      ),
    };
  }
  return serialized;
};

export const logger = pino({
  level: env.LOG_LEVEL,
  base: { env: env.APP_ENV },
  timestamp: pino.stdTimeFunctions.isoTime,
  // Every line written inside a request carries its id.
  mixin: () => {
    const context = currentContext();
    return context ? { requestId: context.requestId } : {};
  },
  serializers: { err: serializeError },
  redact: {
    paths: [
      ...secrets.flatMap((key) => [key, `*.${key}`, `*.*.${key}`]),
      "headers.authorization",
      "headers.cookie",
      'headers["set-cookie"]',
    ],
    censor: "[redacted]",
  },
  // JSON on the VPS, so `docker compose logs` can be searched and shipped; readable lines locally.
  ...(env.NODE_ENV === "development" && { transport: { target: "pino-pretty" } }),
});

// For scripts, just before process.exit(): in development the readable lines are written by a worker thread
// (pino-pretty), and exiting while it still holds some loses them (on Windows the exit also crashes). Ends the stream
// and waits for the worker to finish writing. Elsewhere the lines are written synchronously, so it only flushes.
export const closeLogger = async () => {
  const stream = (logger as unknown as Record<symbol, unknown>)[pino.symbols.streamSym] as
    | { worker?: unknown; once: (event: "close", listener: () => void) => void; end: () => void }
    | undefined;
  if (!stream?.worker) {
    logger.flush();
    return;
  }
  await new Promise<void>((resolve) => {
    stream.once("close", resolve);
    stream.end();
  });
};
