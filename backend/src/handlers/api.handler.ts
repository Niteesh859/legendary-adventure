import { configure as serverlessExpress } from "@codegenie/serverless-express";
import { createApp } from "../app.js";

export const handler = serverlessExpress({
  app: createApp(),
  respondWithErrors: false,
});
