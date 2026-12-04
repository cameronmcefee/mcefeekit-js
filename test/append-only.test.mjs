import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, describe, it } from "node:test";

import { root } from "./flavors.mjs";

const script = join(root, "scripts", "append-only.mjs");
const work = mkdtempSync(join(tmpdir(), "mcefeekit-append-only-"));
after(() => rmSync(work, { recursive: true, force: true }));

function git(cwd, ...args) {
  const result = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd, encoding: "utf8" });
  assert.equal(result.status, 0, `git ${args.join(" ")}: ${result.stderr}`);
  return result.stdout;
}

function put(repo, path, text) {
  mkdirSync(dirname(join(repo, path)), { recursive: true });
  writeFileSync(join(repo, path), text);
}

// A repo with `main` holding two golden files and a decoy, and a `pr` branch
// the test then changes one way.
let counter = 0;
function prRepo(paths = ["Fixtures/Recipe/v1.json", "Sources/Fixtures/Deep/Er/v2.json"]) {
  const repo = join(work, `repo-${(counter += 1)}`);
  mkdirSync(repo);
  git(repo, "init", "-q", "-b", "main");
  for (const path of paths) put(repo, path, `{ "path": "${path}" }\n`);
  put(repo, "Fixtures/Recipe/notes.json", "{}\n");
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "base");
  git(repo, "checkout", "-q", "-b", "pr");
  return repo;
}

function commit(repo) {
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "change");
}

function run(repo, ...args) {
  return spawnSync(process.execPath, [script, "--base", "main", ...args], { cwd: repo, encoding: "utf8" });
}

describe("append-only script", () => {
  it("passes when a pull request only adds golden files", () => {
    const repo = prRepo();
    put(repo, "Fixtures/Recipe/v2.json", "{}\n");
    put(repo, "Sources/Fixtures/Deep/Er/v3.json", "{}\n");
    commit(repo);
    const result = run(repo);
    assert.equal(result.status, 0, result.stderr);
  });

  it("passes when the pull request touches files that are not golden files", () => {
    const repo = prRepo();
    put(repo, "Fixtures/Recipe/notes.json", '{ "changed": true }\n');
    put(repo, "src/other.json", "{}\n");
    commit(repo);
    assert.equal(run(repo).status, 0);
  });

  it("fails when a golden file is modified", () => {
    const repo = prRepo();
    put(repo, "Fixtures/Recipe/v1.json", '{ "edited": true }\n');
    commit(repo);
    const result = run(repo);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Fixtures\/Recipe\/v1\.json \(modified\)/);
    assert.match(result.stderr, /Expected files that exist on main to be unchanged/);
  });

  it("fails when a golden file is deleted", () => {
    const repo = prRepo();
    rmSync(join(repo, "Fixtures/Recipe/v1.json"));
    commit(repo);
    const result = run(repo);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /v1\.json \(deleted\)/);
  });

  it("fails when a golden file is renamed, even with identical contents", () => {
    const repo = prRepo();
    renameSync(join(repo, "Fixtures/Recipe/v1.json"), join(repo, "Fixtures/Recipe/v1-renamed.json"));
    commit(repo);
    const result = run(repo);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Fixtures\/Recipe\/v1\.json \(deleted\)/);
  });

  it("fails when a golden file changes type, such as into a symlink", () => {
    const repo = prRepo();
    rmSync(join(repo, "Fixtures/Recipe/v1.json"));
    spawnSync("ln", ["-s", "notes.json", join(repo, "Fixtures/Recipe/v1.json")]);
    commit(repo);
    const result = run(repo);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /v1\.json \(type-changed\)/);
  });

  it("fails for a golden file under a nested Fixtures directory", () => {
    const repo = prRepo();
    put(repo, "Sources/Fixtures/Deep/Er/v2.json", '{ "edited": true }\n');
    commit(repo);
    const result = run(repo);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Sources\/Fixtures\/Deep\/Er\/v2\.json \(modified\)/);
  });

  it("fails for a golden file at the top of the repo's Fixtures directory", () => {
    const repo = prRepo(["Fixtures/v1.json"]);
    put(repo, "Fixtures/v1.json", "{}\n");
    commit(repo);
    assert.equal(run(repo).status, 1);
  });

  it("compares against the merge base, so a change that landed on main later is not blamed on the branch", () => {
    const repo = prRepo();
    git(repo, "checkout", "-q", "main");
    put(repo, "Fixtures/Recipe/v1.json", '{ "landed": true }\n');
    commit(repo);
    git(repo, "checkout", "-q", "pr");
    put(repo, "Fixtures/Recipe/v2.json", "{}\n");
    commit(repo);
    assert.equal(run(repo).status, 0);
  });

  it("exits nonzero, naming the ref, when --base does not resolve", () => {
    const repo = prRepo();
    const result = spawnSync(process.execPath, [script, "--base", "origin/nowhere"], { cwd: repo, encoding: "utf8" });
    assert.equal(result.status, 2);
    assert.match(result.stderr, /expected origin\/nowhere to name a commit/);
    assert.match(result.stderr, /fetch-depth: 0/);
  });

  it("exits nonzero without --base", () => {
    const repo = prRepo();
    const result = spawnSync(process.execPath, [script], { cwd: repo, encoding: "utf8" });
    assert.equal(result.status, 2);
    assert.match(result.stderr, /expected --base/);
  });

  it("exits nonzero when the histories share no merge base", () => {
    const repo = prRepo();
    git(repo, "checkout", "-q", "--orphan", "island");
    put(repo, "island.txt", "x\n");
    commit(repo);
    const result = run(repo, "--head", "island");
    assert.equal(result.status, 2);
    assert.match(result.stderr, /fetch-depth: 0/);
  });

  it("accepts --cwd for a repo other than the working directory", () => {
    const repo = prRepo();
    put(repo, "Fixtures/Recipe/v1.json", '{ "edited": true }\n');
    commit(repo);
    const result = spawnSync(process.execPath, [script, "--base", "main", "--cwd", repo], { cwd: tmpdir(), encoding: "utf8" });
    assert.equal(result.status, 1);
  });
});
