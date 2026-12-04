#!/usr/bin/env node
// Tags a release: node scripts/release.mjs <version>   (for example 1.0.0)
// It refuses unless the tag would point at exactly what consumers will install.
// It tags locally and never pushes.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { checkDist } from "./check-dist.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function fail(message) {
  process.stderr.write(`${message}\n`);
  process.exit(1);
}

function git(...args) {
  const result = spawnSync("git", args, { cwd: root, encoding: "utf8" });
  if (result.error) fail(`release expected to run git, but starting it failed (${result.error.message}).`);
  return result;
}

const version = process.argv[2];
if (!version || !/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(version)) {
  fail(`release expected a version such as 1.0.0 or 1.0.0-rc.1, but received ${version ?? "nothing"}.`);
}
const tag = `v${version}`;

const packageVersion = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version;
if (packageVersion !== version) {
  fail(`release expected package.json's version to equal ${version}, but it is ${packageVersion}. Bump it, rebuild, and commit first.`);
}

const status = git("status", "--porcelain", "--untracked-files=all");
if (status.status !== 0) fail(`release expected git status to succeed, but it failed (${status.stderr.trim()}).`);
if (status.stdout.trim() !== "") {
  fail(`release expected a clean working tree, but found:\n${status.stdout.trimEnd()}`);
}

const existing = git("rev-parse", "--verify", "--quiet", `refs/tags/${tag}`);
if (existing.status === 0) {
  fail(`release expected ${tag} not to exist, but it does. A published tag is never moved; release a new version instead.`);
}

const problems = checkDist();
if (problems.length > 0) {
  fail(`release expected dist/ to equal a fresh build, but ${problems.length} file${problems.length === 1 ? "" : "s"} differ:\n- ${problems.join("\n- ")}\nRun "node scripts/build.mjs" and commit dist/.`);
}

const tagged = git("tag", "-a", tag, "-m", `Release ${tag}`);
if (tagged.status !== 0) fail(`release expected git tag to succeed, but it failed (${tagged.stderr.trim()}).`);
process.stdout.write(`Tagged ${tag} at ${git("rev-parse", "--short", "HEAD").stdout.trim()}. Push it with: git push origin ${tag}\n`);
