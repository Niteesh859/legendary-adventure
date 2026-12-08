import express, { type ErrorRequestHandler } from "express";
import { randomUUID } from "node:crypto";
import { healthResponse } from "./health.js";

export function createApp(
  log: (entry: object) => void = (entry) => console.log(JSON.stringify(entry)),
) {
  const app = express();
  app.disable("x-powered-by");
  app.use((_req, res, next) => {
    const requestId = randomUUID();
    res.locals.requestId = requestId;
    res.setHeader("X-Request-Id", requestId);
    res.on("finish", () =>
      log({ request_id: requestId, status: res.statusCode }),
    );
    next();
  });
  app.use(express.json({ limit: "16kb" }));
  app.get("/", (_req, res) => res.send("Hello World!"));
  app.get("/health", (_req, res) => res.json(healthResponse));
  app.use((_req, res) =>
    res.status(404).json({
      error: {
        code: "NOT_FOUND",
        message: "Resource not found",
        request_id: res.locals.requestId,
      },
    }),
  );
  const onError: ErrorRequestHandler = (err, _req, res, _next) => {
    const status = err.status === 413 ? 413 : err.status === 400 ? 400 : 500;
    res.status(status).json({
      error: {
        code: status === 500 ? "INTERNAL_ERROR" : "INVALID_REQUEST",
        message: status === 500 ? "Internal server error" : "Invalid request",
        request_id: res.locals.requestId,
      },
    });
  };
  app.use(onError);
  return app;
}
