import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe, it } from "node:test";

import { root } from "./flavors.mjs";

const work = mkdtempSync(join(tmpdir(), "mcefeekit-release-"));
after(() => rmSync(work, { recursive: true, force: true }));

// A stand-in for gh that prints what the test says CI looks like.
const bin = join(work, "bin");
mkdirSync(bin);
writeFileSync(join(bin, "gh"), '#!/bin/sh\necho "$@" >> "$GH_ARGS_FILE"\nprintf \'%s\' "$FAKE_GH_JSON"\n');
chmodSync(join(bin, "gh"), 0o755);

function run(cwd, args, env = {}) {
  const result = spawnSync("git", args, { cwd, encoding: "utf8" });
  assert.equal(result.status, 0, `git ${args.join(" ")}: ${result.stderr}`);
  return result.stdout.trim();
}

let counter = 0;
// The current working tree, committed on main and pushed to a local origin, so
// the script under test is the one in this checkout and not the last commit.
function release() {
  const dir = join(work, `r${(counter += 1)}`);
  const origin = join(work, `o${counter}.git`);
  mkdirSync(dir);
  const files = spawnSync("git", ["ls-files", "-co", "--exclude-standard", "-z"], { cwd: root, encoding: "utf8" })
    .stdout.split("\0")
    .filter(Boolean);
  for (const file of files) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    cpSync(join(root, file), join(dir, file));
  }
  symlinkSync(join(root, "node_modules"), join(dir, "node_modules"));
  run(dir, ["init", "-q", "-b", "main"]);
  writeFileSync(join(dir, ".git", "info", "exclude"), "node_modules\n");
  run(dir, ["config", "user.name", "t"]);
  run(dir, ["config", "user.email", "t@example.com"]);
  run(dir, ["add", "-A"]);
  run(dir, ["commit", "-q", "-m", "base"]);
  run(work, ["init", "-q", "--bare", "-b", "main", origin]);
  run(dir, ["remote", "add", "origin", origin]);
  run(dir, ["push", "-q", "origin", "main"]);
  return { dir, head: run(dir, ["rev-parse", "HEAD"]), argsFile: join(work, `gh-args-${counter}`) };
}

function tag(repo, version, ci) {
  return spawnSync(process.execPath, ["scripts/release.mjs", version], {
    cwd: repo.dir,
    encoding: "utf8",
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, FAKE_GH_JSON: JSON.stringify(ci), GH_ARGS_FILE: repo.argsFile },
  });
}

const { version: current } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const green = (head) => [{ status: "completed", conclusion: "success", headSha: head }];

describe("release script", () => {
  it("tags a clean commit that is on origin/main with a green CI run and a matching dist", () => {
    const repo = release();
    const result = tag(repo, current, green(repo.head));
    assert.equal(result.status, 0, result.stderr);
    assert.equal(run(repo.dir, ["tag", "-l"]), `v${current}`);
  });

  it("asks gh for the ci.yml runs on main", () => {
    const repo = release();
    tag(repo, current, green(repo.head));
    const args = readFileSync(repo.argsFile, "utf8");
    assert.match(args, /run list --workflow ci\.yml --branch main --json status,conclusion,headSha/);
  });

  it("refuses a commit that is not on origin/main", () => {
    const repo = release();
    writeFileSync(join(repo.dir, "extra.txt"), "x\n");
    run(repo.dir, ["add", "-A"]);
    run(repo.dir, ["commit", "-q", "-m", "unpushed"]);
    const result = tag(repo, current, green(run(repo.dir, ["rev-parse", "HEAD"])));
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /to be on origin\/main/);
  });

  for (const [label, ci, pattern] of [
    ["no CI run for HEAD", (head) => green("0".repeat(40)), /found none/],
    ["a CI run still in progress", (head) => [{ status: "in_progress", conclusion: "", headSha: head }], /in_progress/],
    ["a failed CI run", (head) => [{ status: "completed", conclusion: "failure", headSha: head }], /completed\/failure/],
    ["no runs at all", () => [], /found none/],
  ]) {
    it(`refuses ${label}`, () => {
      const repo = release();
      const result = tag(repo, current, ci(repo.head));
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, pattern);
      assert.equal(run(repo.dir, ["tag", "-l"]), "");
    });
  }

  it("refuses a dirty tree, a version that does not match, and an existing tag", () => {
    const repo = release();
    writeFileSync(join(repo.dir, "stray.txt"), "x\n");
    assert.match(tag(repo, current, green(repo.head)).stderr, /clean working tree/);
    rmSync(join(repo.dir, "stray.txt"));
    assert.match(tag(repo, "9.9.9", green(repo.head)).stderr, /to equal 9\.9\.9/);
    assert.equal(tag(repo, current, green(repo.head)).status, 0);
    assert.match(tag(repo, current, green(repo.head)).stderr, /not to exist/);
  });

  it("refuses a dist that differs from a fresh build", () => {
    const repo = release();
    writeFileSync(join(repo.dir, "dist", "esm", "versioned", "index.js"), "// drift\n", { flag: "a" });
    run(repo.dir, ["commit", "-qam", "drift"]);
    run(repo.dir, ["push", "-q", "origin", "main"]);
    const result = tag(repo, current, green(run(repo.dir, ["rev-parse", "HEAD"])));
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /to equal a fresh build/);
  });
});
