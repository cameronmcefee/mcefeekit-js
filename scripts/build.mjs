// Builds both module formats into one directory. `check-dist.mjs` and
// `release.mjs` import `build` to compare a fresh build against `dist/`.
import { spawnSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const tsc = join(root, "node_modules", "typescript", "bin", "tsc");

/** Builds into `outDir`, replacing whatever was there. */
export function build(outDir) {
  rmSync(outDir, { recursive: true, force: true });
  for (const flavor of ["esm", "cjs"]) {
    const result = spawnSync(
      process.execPath,
      [tsc, "-p", join(root, `tsconfig.${flavor}.json`), "--outDir", join(outDir, flavor)],
      { cwd: root, stdio: "inherit" },
    );
    if (result.status !== 0) {
      throw new Error(`Expected the ${flavor} build to succeed, but tsc exited ${result.status}.`);
    }
  }
  // Without this marker the root package's "type": "module" would make Node read
  // the CommonJS output as ES modules.
  mkdirSync(join(outDir, "cjs"), { recursive: true });
  writeFileSync(join(outDir, "cjs", "package.json"), `${JSON.stringify({ type: "commonjs" }, null, 2)}\n`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  build(join(root, "dist"));
}
