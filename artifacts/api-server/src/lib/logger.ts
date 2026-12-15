import pino from "pino";

const isProduction = process.env.NODE_ENV === "production";

export const logger = pino({
  level: process.env.LOG_LEVEL ?? "info",
  redact: [
    "req.headers.authorization",
    "req.headers.cookie",
    "res.headers['set-cookie']",
    "token",
    "*.token",
    "campaign.token",
    "req.body.token",
    "req.body.aiToken",
    "aiToken",
    "*.aiToken",
    "access_token",
    "*.access_token",
    "err.params",
    "err.query",
    "err.cause.params",
    "err.cause.query",
  ],
  ...(isProduction
    ? {}
    : {
        transport: {
          target: "pino-pretty",
          options: { colorize: true },
        },
      }),
});
