import { App, DefaultStackSynthesizer, Tags } from "aws-cdk-lib";
import { readConfig, region, type Config } from "./config.js";
import { PlatformStack } from "./platform-stack.js";
import { pathToFileURL } from "node:url";

export function createApp(config: Config) {
  const app = new App({ analyticsReporting: false });
  const qualifier = config.stage === "dev" ? "filmdev" : "filmprod";
  const stack = new PlatformStack(
    app,
    `FilmAssets-${config.stage}`,
    config,
    qualifier,
    {
      env: { region, account: config.account },
      synthesizer: new DefaultStackSynthesizer({ qualifier }),
      terminationProtection: config.stage === "prod",
    },
  );
  Tags.of(stack).add("Application", "FilmAssets");
  Tags.of(stack).add("Environment", config.stage);
  return { app, stack };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  createApp(readConfig(process.env)).app.synth();
}
