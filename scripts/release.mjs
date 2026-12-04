#!/usr/bin/env node
// Tags a release: node scripts/release.mjs <version>   (for example 1.0.0)
// It refuses unless the tag would point at exactly what consumers will install:
// a commit that is on origin/main, whose CI run passed, with a committed dist
// equal to a fresh build. It tags locally and never pushes.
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

// A stale origin/main would let an unpushed commit look released, so refresh it
// first; a failed fetch refuses rather than trusting what is there.
const fetched = git("fetch", "--quiet", "origin", "main");
if (fetched.status !== 0) {
  fail(`release expected to fetch origin/main, but git fetch failed (${fetched.stderr.trim()}).`);
}
const head = git("rev-parse", "HEAD").stdout.trim();
const contained = git("merge-base", "--is-ancestor", head, "origin/main");
if (contained.status !== 0) {
  fail(`release expected HEAD (${head.slice(0, 7)}) to be on origin/main, but it is not. Merge and push it first.`);
}

// CI is read from GitHub, not re-run here, so the tag can't outrun the check
// that proves the build and the consumers.
const gh = spawnSync("gh", ["run", "list", "--workflow", "ci.yml", "--branch", "main", "--json", "status,conclusion,headSha", "--limit", "100"], { cwd: root, encoding: "utf8" });
if (gh.error || gh.status !== 0) {
  fail(`release expected gh run list to succeed, but it failed (${gh.error?.message ?? gh.stderr.trim()}).`);
}
let runs;
try {
  runs = JSON.parse(gh.stdout);
} catch {
  fail(`release expected gh run list to print JSON, but received ${gh.stdout.slice(0, 80)}.`);
}
const forHead = runs.filter((run) => run.headSha === head);
if (forHead.length === 0) {
  fail(`release expected a ci.yml run on main for HEAD (${head.slice(0, 7)}), but found none. Wait for CI to start.`);
}
if (!forHead.some((run) => run.status === "completed" && run.conclusion === "success")) {
  const seen = forHead.map((run) => `${run.status}/${run.conclusion || "none"}`).join(", ");
  fail(`release expected a green ci.yml run for HEAD (${head.slice(0, 7)}), but found ${seen}.`);
}

const problems = checkDist();
if (problems.length > 0) {
  fail(`release expected dist/ to equal a fresh build, but ${problems.length} file${problems.length === 1 ? "" : "s"} differ:\n- ${problems.join("\n- ")}\nRun "npm run build:dist" and commit dist/.`);
}

const tagged = git("tag", "-a", tag, "-m", `Release ${tag}`);
if (tagged.status !== 0) fail(`release expected git tag to succeed, but it failed (${tagged.stderr.trim()}).`);
process.stdout.write(`Tagged ${tag} at ${git("rev-parse", "--short", "HEAD").stdout.trim()}. Push it with: git push origin ${tag}\n`);
