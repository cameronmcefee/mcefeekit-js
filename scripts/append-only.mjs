#!/usr/bin/env node
// Fails when a pull request modifies, deletes, renames, or retypes a golden file
// that already exists on the base branch. Run it from any repo's CI:
//
//   node node_modules/@cameronmcefee/mcefeekit/scripts/append-only.mjs --base origin/main
//
// Exit codes: 0 all clear, 1 a golden file was changed, 2 usage or git trouble.
import { spawnSync } from "node:child_process";
import { parseArgs } from "node:util";

// Renames are turned off so a rename reads as a delete plus an add: the old
// name is gone from the history either way, and the delete is what must fail.
const pathspec = ":(glob)**/Fixtures/**/v*.json";

function fail(code, message) {
  process.stderr.write(`${message}\n`);
  process.exit(code);
}

function git(args, cwd) {
  const result = spawnSync("git", args, { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (result.error) {
    fail(2, `append-only expected to run git, but starting it failed (${result.error.message}).`);
  }
  return result;
}

let values;
try {
  ({ values } = parseArgs({
    options: {
      base: { type: "string" },
      head: { type: "string", default: "HEAD" },
      cwd: { type: "string", default: process.cwd() },
    },
    strict: true,
  }));
} catch (error) {
  fail(2, `append-only expected --base <ref> [--head <ref>] [--cwd <dir>], but received ${process.argv.slice(2).join(" ") || "no arguments"} (${error.message}).`);
}
if (!values.base) {
  fail(2, "append-only expected --base <ref>, such as origin/main, but received none.");
}

const { base, head, cwd } = values;
for (const ref of [base, head]) {
  const resolved = git(["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], cwd);
  if (resolved.status !== 0) {
    fail(
      2,
      `append-only expected ${ref} to name a commit in ${cwd}, but git could not resolve it. In CI, check out with fetch-depth: 0 so the base branch is present.`,
    );
  }
}

const diff = git(["diff", "--no-renames", "--name-status", "-z", `${base}...${head}`, "--", pathspec], cwd);
if (diff.status !== 0) {
  fail(
    2,
    `append-only expected git diff ${base}...${head} to succeed, but it failed (${diff.stderr.trim()}). A shallow clone has no merge base; check out with fetch-depth: 0.`,
  );
}

// `-z` output is `<status>\0<path>\0` pairs, so a path with odd characters can't split a record.
const fields = diff.stdout.split("\0").filter((field) => field !== "");
const changes = [];
for (let index = 0; index + 1 < fields.length; index += 2) {
  const status = fields[index];
  const path = fields[index + 1];
  if (status !== "A") changes.push({ status, path });
}

if (changes.length > 0) {
  const names = { M: "modified", D: "deleted", T: "type-changed" };
  const lines = changes.map(({ status, path }) => `- ${path} (${names[status] ?? `status ${status}`})`);
  fail(
    1,
    `Golden files are append-only. Expected files that exist on ${base} to be unchanged, but ${changes.length} changed:\n${lines.join("\n")}\nAdd a new version's file instead of editing an old one.`,
  );
}
process.stdout.write(`Golden files are append-only: no existing Fixtures/**/v*.json changed since ${base}.\n`);
