import {
  OpenAPIRegistry,
  OpenApiGeneratorV31,
  extendZodWithOpenApi,
} from "@asteasolutions/zod-to-openapi";
import { z } from "zod";
import { writeFile } from "node:fs/promises";
import { stringify } from "yaml";
import { healthSchema } from "../src/health.js";

extendZodWithOpenApi(z);
const registry = new OpenAPIRegistry();
registry.registerPath({
  method: "get",
  path: "/health",
  operationId: "getHealth",
  responses: {
    200: {
      description: "Process is live",
      content: { "application/json": { schema: healthSchema } },
    },
  },
});
const document = new OpenApiGeneratorV31(registry.definitions).generateDocument(
  {
    openapi: "3.1.0",
    info: { title: "Film Assets API", version: "0.1.0" },
  },
);
await writeFile(
  new URL("../../docs/openapi.yaml", import.meta.url),
  stringify(document),
);
