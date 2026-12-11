import assert from "node:assert/strict";
import test from "node:test";
import { handler as api } from "../build/lambda/api/index.cjs";
import { handler as worker } from "../build/lambda/worker/index.cjs";
import { gateway } from "../local/gateway.mjs";

test("bundled Express handler serves API Gateway v2 health", async () => {
  const result = await api(
    {
      version: "2.0",
      routeKey: "GET /health",
      rawPath: "/health",
      rawQueryString: "",
      headers: {},
      requestContext: {
        http: { method: "GET", path: "/health", sourceIp: "127.0.0.1" },
      },
      isBase64Encoded: false,
    },
    {},
  );
  assert.equal(result.statusCode, 200);
  assert.deepEqual(JSON.parse(result.body), { status: "ok" });
  assert.ok(result.headers["x-request-id"]);
});

test("bundled Express handles API preflight without JWT claims", async () => {
  const result = await api(
    {
      version: "2.0",
      routeKey: "OPTIONS /v1/{proxy+}",
      rawPath: "/v1/me",
      rawQueryString: "",
      headers: {
        origin: "http://localhost:3000",
        "access-control-request-method": "GET",
        "access-control-request-headers": "authorization",
      },
      requestContext: {
        http: { method: "OPTIONS", path: "/v1/me", sourceIp: "127.0.0.1" },
      },
      isBase64Encoded: false,
    },
    {},
  );
  assert.equal(result.statusCode, 204);
  assert.equal(result.body ?? "", "");
});

test("bundled worker recognizes only the configured queue identities and schedule envelope", async (t) => {
  t.mock.method(console, "log", () => {});
  process.env.APP_ENV = "dev";
  process.env.SQS_GENERATION_ARN = "arn:example:generation";
  process.env.SQS_DLQ_ARN = "arn:example:dead-letter";
  t.after(() => {
    delete process.env.APP_ENV;
    delete process.env.SQS_GENERATION_ARN;
    delete process.env.SQS_DLQ_ARN;
  });

  const scheduled = {
    source: "film-assets.scheduler",
    schema_version: 1,
    environment: "dev",
  };
  assert.deepEqual(await worker(scheduled), { status: "wiring_only" });
  await assert.rejects(
    worker({ ...scheduled, environment: "prod" }),
    /Unsupported worker event/,
  );

  const delivery = (eventSourceARN) => ({
    Records: [{ eventSourceARN, eventSource: "aws:sqs", body: "opaque body" }],
  });
  await assert.rejects(
    worker(delivery(process.env.SQS_GENERATION_ARN)),
    /Generation handling is disabled/,
  );
  await assert.rejects(
    worker(delivery(process.env.SQS_DLQ_ARN)),
    /Dead-letter handling is disabled/,
  );
  await assert.rejects(
    worker(delivery("arn:example:unrelated")),
    /Unsupported worker event/,
  );
  await assert.rejects(
    worker({
      Records: [
        ...delivery(process.env.SQS_DLQ_ARN).Records,
        ...delivery(process.env.SQS_GENERATION_ARN).Records,
      ],
    }),
    /Unsupported worker event/,
  );
  const messages = console.log.mock.calls.map(
    ({ arguments: [value] }) => value,
  );
  assert.ok(messages.every((entry) => !entry.includes("opaque body")));
  const metric = messages
    .map((entry) => JSON.parse(entry))
    .find((entry) => entry.JobDeadLettered);
  assert.equal(metric.DlqHandlerErrors, 1);
  assert.equal(metric.Environment, "dev");
});

test("local gateway lets the browser request a sign-in token", async (t) => {
  const local = await gateway();
  t.after(() => local.close());
  const origin = "http://localhost:3000";
  const preflight = await fetch(local.issuer + "/local/token", {
    method: "OPTIONS",
    headers: {
      origin,
      "access-control-request-method": "POST",
      "access-control-request-headers": "x-local-test",
    },
  });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get("access-control-allow-origin"), origin);
  const allowed = preflight.headers
    .get("access-control-allow-headers")
    .toLowerCase()
    .split(/\s*,\s*/);
  assert.ok(allowed.includes("x-local-test"));
  const token = await fetch(local.issuer + "/local/token", {
    method: "POST",
    headers: { origin, "x-local-test": "1" },
  });
  assert.equal(token.status, 200);
  assert.equal(token.headers.get("access-control-allow-origin"), origin);
  assert.equal((await token.text()).split(".").length, 3);
});
