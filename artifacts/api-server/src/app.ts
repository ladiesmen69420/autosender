import express, { type Express, type ErrorRequestHandler } from "express";
import cors from "cors";
import pinoHttp from "pino-http";
import { clerkMiddleware } from "@clerk/express";
import { CLERK_PROXY_PATH, clerkProxyMiddleware } from "./middlewares/clerkProxyMiddleware";
import router from "./routes";
import { logger } from "./lib/logger";
import { configuredCorsOrigins, isAllowedCorsOrigin, safeErrorCode } from "./lib/security";

const app: Express = express();

app.use(
  pinoHttp({
    logger,
    serializers: {
      req(req) {
        return {
          id: req.id,
          method: req.method,
          url: req.url?.split("?")[0],
        };
      },
      res(res) {
        return {
          statusCode: res.statusCode,
        };
      },
    },
  }),
);

app.use(CLERK_PROXY_PATH, clerkProxyMiddleware());

const configuredOrigins = configuredCorsOrigins(process.env);

app.use((req, res, next) => {
  cors({
    credentials: true,
    origin: (origin, callback) => {
      if (isAllowedCorsOrigin(origin, configuredOrigins)) {
        callback(null, true);
        return;
      }
      req.log.warn({ method: req.method, path: req.path }, "CORS origin rejected");
      callback(null, false);
    },
  })(req, res, next);
});
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.use(clerkMiddleware());

app.use("/api", (_req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  next();
}, router);

app.use("/api", (_req, res) => {
  res.status(404).json({ error: "API route not found" });
});

const apiErrorHandler: ErrorRequestHandler = (err, req, res, next) => {
  if (res.headersSent) { next(err); return; }
  const status = typeof err?.status === "number" && Number.isInteger(err.status) &&
    err.status >= 400 && err.status < 500 ? err.status : 500;
  req.log.error({ status, code: safeErrorCode(err) }, "API request failed");
  res.setHeader("Cache-Control", "no-store");
  res.status(status).json({
    error: status === 400 ? "Invalid request" :
      status === 413 ? "Request body too large" :
      status === 415 ? "Unsupported media type" :
      status < 500 ? "Request rejected" : "Internal server error",
  });
};
app.use(apiErrorHandler);

export default app;
