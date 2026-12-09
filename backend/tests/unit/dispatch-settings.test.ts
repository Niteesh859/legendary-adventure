import { expect, test } from "vitest";
import { dispatchSettings } from "../../src/modules/jobs/dispatch-settings.js";

test("local dispatch is explicit and repair remains bounded", () => {
  expect(dispatchSettings({})).toEqual({
    LOCAL_DISPATCH_ENABLED: "false",
    DISPATCH_COOLDOWN_SECONDS: 60,
    DISPATCH_MAINTENANCE_BATCH: 5,
  });
  expect(
    dispatchSettings({
      LOCAL_DISPATCH_ENABLED: "true",
      DISPATCH_COOLDOWN_SECONDS: "5",
      DISPATCH_MAINTENANCE_BATCH: "7",
    }),
  ).toMatchObject({
    LOCAL_DISPATCH_ENABLED: "true",
    DISPATCH_COOLDOWN_SECONDS: 5,
  });
  for (const configuration of [
    { LOCAL_DISPATCH_ENABLED: "yes" },
    { DISPATCH_COOLDOWN_SECONDS: "0" },
    { DISPATCH_MAINTENANCE_BATCH: "8" },
  ])
    expect(() => dispatchSettings(configuration)).toThrow(
      "Invalid dispatch configuration",
    );
});
