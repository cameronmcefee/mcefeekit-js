#!/usr/bin/env node
// Fails when the committed `dist/` is not what a fresh build produces, because
// consumers install the committed files and never run a build.
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { build } from "./build.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function files(dir) {
  const found = [];
  const walk = (current) => {
    for (const name of readdirSync(current).sort()) {
      const path = join(current, name);
      if (statSync(path).isDirectory()) walk(path);
      else found.push(relative(dir, path));
    }
  };
  walk(dir);
  return found;
}

/** The differences between two build folders, one line each. */
export function compareBuilds(committedDir, freshDir) {
  const committed = new Set(files(committedDir));
  const fresh = new Set(files(freshDir));
  const problems = [];
  for (const path of [...fresh].sort()) {
    if (!committed.has(path)) problems.push(`${path}: a fresh build writes it, but it is not committed`);
    else if (!readFileSync(join(committedDir, path)).equals(readFileSync(join(freshDir, path)))) {
      problems.push(`${path}: differs from a fresh build`);
    }
  }
  for (const path of [...committed].sort()) {
    if (!fresh.has(path)) problems.push(`${path}: committed, but a fresh build does not write it`);
  }
  return problems;
}

export function checkDist() {
  const temp = mkdtempSync(join(tmpdir(), "mcefeekit-dist-"));
  try {
    build(temp);
    return compareBuilds(join(root, "dist"), temp);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const problems = checkDist();
  if (problems.length > 0) {
    process.stderr.write(`Expected dist/ to equal a fresh build, but ${problems.length} file${problems.length === 1 ? "" : "s"} differ:\n- ${problems.join("\n- ")}\nRun "node scripts/build.mjs" and commit dist/.\n`);
    process.exit(1);
  }
  process.stdout.write("dist/ equals a fresh build.\n");
}
