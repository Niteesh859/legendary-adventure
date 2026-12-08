import { createApp } from "./app.js";
import { readConfig } from "./config/env.js";

const { PORT } = readConfig(process.env);
createApp().listen(PORT, "127.0.0.1", () =>
  console.log(JSON.stringify({ event: "listening", port: PORT })),
);
