import { build } from "esbuild";
import { chmodSync } from "node:fs";

const out = "dist/state-ledger.mjs";
await build({
  entryPoints: ["src/cli.ts"],
  outfile: out,
  bundle: true,
  platform: "node",
  target: "node20",
  format: "esm",
  minify: false,
  legalComments: "none",
  banner: {
    js: "#!/usr/bin/env node\nimport { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);",
  },
});
chmodSync(out, 0o755);
console.log(`built ${out}`);
