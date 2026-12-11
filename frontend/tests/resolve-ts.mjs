// Lets `node --test` load the app's TypeScript modules as they are written for Next.js: extensionless relative
// imports ("./config") resolve to the .ts file, and "@/x" resolves from the frontend folder (tsconfig paths).
// Node strips the types itself; nothing is compiled or installed.
import { registerHooks } from "node:module";

const root = new URL("../", import.meta.url);

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith("@/"))
      specifier = new URL(specifier.slice(2), root).href;
    try {
      return nextResolve(specifier, context);
    } catch (err) {
      const relative = /^(\.{1,2}\/|file:)/.test(specifier);
      if (!relative || /\.[cm]?[jt]sx?$/.test(specifier)) throw err;
      return nextResolve(`${specifier}.ts`, context);
    }
  },
});
