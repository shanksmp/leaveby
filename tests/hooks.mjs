// Lets Node's test runner load the app's TypeScript the way Next does ("@/..." and no file extensions).
import { registerHooks } from "node:module";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
const root = new URL("../", import.meta.url).href;
registerHooks({
  resolve(spec, ctx, next) {
    if (spec.startsWith("@/")) spec = root + spec.slice(2);
    if (/^(\.|file:)/.test(spec) && !/\.\w+$/.test(spec)) {
      const url = new URL(spec, ctx.parentURL).href + ".ts";
      if (existsSync(fileURLToPath(url))) spec = url;
    }
    return next(spec, ctx);
  },
  load(url, ctx, next) {
    if (!url.endsWith(".json")) return next(url, ctx);
    return { format: "module", shortCircuit: true, source: `export default ${readFileSync(fileURLToPath(url), "utf8")}` };
  },
});
