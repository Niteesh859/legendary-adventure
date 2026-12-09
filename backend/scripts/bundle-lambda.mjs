import { build } from "esbuild";

for (const handler of ["api", "worker"]) {
  await build({
    entryPoints: [`src/handlers/${handler}.handler.ts`],
    outfile: `build/lambda/${handler}/index.cjs`,
    bundle: true,
    platform: "node",
    target: "node26",
    format: "cjs",
    legalComments: "linked",
  });
}
