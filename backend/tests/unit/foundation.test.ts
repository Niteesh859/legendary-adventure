import { describe, it, expect, vi } from "vitest";
import request from "supertest";
import { createApp } from "../../src/app.js";
import { readConfig } from "../../src/config/env.js";

describe("foundation", () => {
  it("starts with mock-only defaults and rejects invalid settings", () => {
    expect(readConfig({})).toEqual({
      PORT: 5000,
      PROVIDER_MODE: "mock",
      LIVE_GENERATION_ENABLED: "false",
    });
    for (const env of [
      { PORT: "0" },
      { LIVE_GENERATION_ENABLED: "true" },
      { PROVIDER_MODE: "live" },
    ])
      expect(() => readConfig(env)).toThrow("Invalid configuration");
  });
  it("serves liveness and the existing root", async () => {
    const app = createApp(vi.fn());
    await request(app).get("/health").expect(200, { status: "ok" });
    await request(app).get("/").expect(200, "Hello World!");
  });
  it("correlates failures without leaking request data", async () => {
    const log = vi.fn();
    const app = createApp(log);
    const res = await request(app)
      .post("/?secret=private-marker")
      .set("Authorization", "Bearer private-marker")
      .type("json")
      .send("{private-marker")
      .expect(400);
    expect(res.body.error.request_id).toBe(res.headers["x-request-id"]);
    expect(JSON.stringify([log.mock.calls, res.body])).not.toContain(
      "private-marker",
    );
    await request(app).get("/missing").expect(404);
  });
});
