// Every suite runs against the built output of both module formats, because
// that is what consumers load. A missing build fails loudly instead of skipping.
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);

function entry(flavor, name) {
  const path = join(root, "dist", flavor, "versioned", `${name}.js`);
  if (!existsSync(path)) {
    throw new Error(`Expected a build at ${path}, but it does not exist. Run "node scripts/build.mjs" first.`);
  }
  return path;
}

export const flavors = [
  {
    name: "esm",
    versioned: await import(pathToFileURL(entry("esm", "index")).href),
    testing: await import(pathToFileURL(entry("esm", "testing")).href),
  },
  {
    name: "cjs",
    versioned: require(entry("cjs", "index")),
    testing: require(entry("cjs", "testing")),
  },
];
