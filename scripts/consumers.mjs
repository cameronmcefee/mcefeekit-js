#!/usr/bin/env node
// Installs the packed package into throwaway consumer projects, the way a real
// consumer gets it, and checks it from there. Everything runs locally; CI calls
// the same subcommands.
//
//   node scripts/consumers.mjs types    type-check every cell under each compiler
//   node scripts/consumers.mjs runtime  require() and import() both subpaths
//   node scripts/consumers.mjs browser  bundle /versioned with esbuild for a browser
//   node scripts/consumers.mjs jest     a Jest 28 + ts-jest project
//   node scripts/consumers.mjs pnpm     install with pnpm 10, scripts ignored
//   node scripts/consumers.mjs attw     @arethetypeswrong/cli on the tarball
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const cells = JSON.parse(readFileSync(join(root, "consumers", "cells.json"), "utf8"));
const { version } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));

// Each compiler is a devDependency under its own alias, so all three run offline.
const compilers = {
  "5.1.6": join(root, "node_modules", "typescript", "bin", "tsc"),
  "6.0.3": join(root, "node_modules", "ts-six", "bin", "tsc"),
  "7.0.2": join(root, "node_modules", "ts-newest", "bin", "tsc"),
};

const work = process.env.CONSUMERS_WORKDIR ?? mkdtempSync(join(tmpdir(), "mcefeekit-consumers-"));
mkdirSync(work, { recursive: true });

const failures = [];

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { encoding: "utf8", ...options });
  if (result.error) throw new Error(`Expected ${command} to start, but it failed (${result.error.message}).`);
  return result;
}

function must(label, result) {
  if (result.status !== 0) {
    failures.push(label);
    process.stdout.write(`FAIL ${label}\n${result.stdout ?? ""}${result.stderr ?? ""}\n`);
    return false;
  }
  process.stdout.write(`ok   ${label}\n`);
  return true;
}

function pack() {
  const dest = join(work, "pack");
  mkdirSync(dest, { recursive: true });
  const result = run("npm", ["pack", "--pack-destination", dest, "--json", "--ignore-scripts"], { cwd: root });
  if (result.status !== 0) throw new Error(`Expected npm pack to succeed, but it failed:\n${result.stderr}`);
  const [{ filename }] = JSON.parse(result.stdout);
  return join(dest, filename);
}

/** A fresh project folder with the tarball installed by npm. */
function project(name, packageJson, tarball, extraInstall = []) {
  const dir = join(work, name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "package.json"), `${JSON.stringify({ name, private: true, ...packageJson }, null, 2)}\n`);
  const install = run("npm", ["install", "--no-audit", "--no-fund", "--ignore-scripts", "--legacy-peer-deps", tarball, ...extraInstall], { cwd: dir });
  if (install.status !== 0) throw new Error(`Expected npm install in ${dir} to succeed, but it failed:\n${install.stderr}`);
  return dir;
}

const headers = {
  esm: `import {
  canonicalStringify,
  createStore,
  versionedModel,
  type VersionedIssue,
  type VersionedModel,
} from "@cameronmcefee/mcefeekit/versioned";
import { checkGoldenFiles } from "@cameronmcefee/mcefeekit/versioned/testing";

`,
  cjs: `import versioned = require("@cameronmcefee/mcefeekit/versioned");
import testing = require("@cameronmcefee/mcefeekit/versioned/testing");

const { canonicalStringify, createStore, versionedModel } = versioned;
const { checkGoldenFiles } = testing;
type VersionedIssue = versioned.VersionedIssue;
type VersionedModel<Current> = versioned.VersionedModel<Current>;

`,
};

function types(tarball) {
  for (const [cell, config] of Object.entries(cells)) {
    const packageJson = config.packageType === null ? {} : { type: config.packageType };
    const dir = project(`cell-${cell}`, packageJson, tarball);
    mkdirSync(join(dir, "src"), { recursive: true });
    writeFileSync(join(dir, "src", "check.ts"), `${headers[config.syntax]}${readFileSync(join(root, "consumers", "shared", "body.ts"), "utf8")}`);
    writeFileSync(
      join(dir, "tsconfig.json"),
      `${JSON.stringify(
        {
          compilerOptions: {
            target: "ES2022",
            lib: ["ES2022"],
            strict: true,
            noUncheckedIndexedAccess: true,
            exactOptionalPropertyTypes: true,
            isolatedModules: true,
            skipLibCheck: false,
            noEmit: true,
            // The testing subpath references `node:fs` only inside its compiled
            // body; its .d.ts must type-check with no Node types installed.
            types: [],
            ...config.compilerOptions,
          },
          include: ["src"],
        },
        null,
        2,
      )}\n`,
    );
    for (const compiler of config.compilers) {
      must(`types ${cell} tsc ${compiler}`, run(process.execPath, [compilers[compiler], "-p", join(dir, "tsconfig.json")], { cwd: dir }));
    }
  }
}

function runtime(tarball) {
  const dir = project("runtime", { type: "module" }, tarball);
  const check = `
    import { createRequire } from "node:module";
    import assert from "node:assert/strict";
    const require = createRequire(import.meta.url);
    for (const subpath of ["versioned", "versioned/testing"]) {
      const id = "@cameronmcefee/mcefeekit/" + subpath;
      const viaImport = await import(id);
      const viaRequire = require(id);
      assert.ok(Object.keys(viaImport).length > 0, id + " imports with exports");
      assert.deepEqual(Object.keys(viaRequire).sort(), Object.keys(viaImport).filter((key) => key !== "default").sort(), id + " exports the same names from both builds");
    }
    for (const bad of ["", "/dist/esm/versioned/index.js", "/missing"]) {
      assert.throws(() => require("@cameronmcefee/mcefeekit" + bad), undefined, "no root export, and dist is not reachable: " + bad);
    }
    const cjs = require("@cameronmcefee/mcefeekit/versioned");
    const esm = await import("@cameronmcefee/mcefeekit/versioned");
    const model = (v) => v.versionedModel({ name: "M", store: v.createStore({ report() {} }), versions: [{ version: 0, parse: (x) => x }], upgrades: [] });
    assert.equal(model(cjs).save({ a: 1 }), model(esm).save({ a: 1 }));
    const error = (() => { try { model(cjs).load(undefined, "x"); } catch (e) { return e; } })();
    assert.ok(!(error instanceof esm.VersionedModelError), "the two builds really are separate classes");
    assert.ok(esm.isVersionedModelError(error), "isVersionedModelError still recognizes the other build's error");
  `;
  writeFileSync(join(dir, "check.mjs"), check);
  must("runtime require() and import() of both subpaths", run(process.execPath, ["check.mjs"], { cwd: dir }));
  const installed = join(dir, "node_modules", "@cameronmcefee", "mcefeekit");
  must("runtime installed package has dist", { status: existsSync(join(installed, "dist", "esm", "versioned", "index.js")) && existsSync(join(installed, "dist", "cjs", "versioned", "index.js")) ? 0 : 1, stderr: `no dist under ${installed}` });
}

async function browser(tarball) {
  const dir = project("browser", { type: "module" }, tarball);
  writeFileSync(join(dir, "entry.mjs"), 'import { createStore, versionedModel } from "@cameronmcefee/mcefeekit/versioned";\nglobalThis.kit = { createStore, versionedModel };\n');
  const { build } = await import(join(root, "node_modules", "esbuild", "lib", "main.js"));
  const result = await build({
    absWorkingDir: dir,
    entryPoints: ["entry.mjs"],
    bundle: true,
    platform: "browser",
    format: "esm",
    write: false,
    metafile: true,
    logLevel: "silent",
  });
  const inputs = Object.keys(result.metafile.inputs);
  const output = result.outputFiles.map((file) => file.text).join("\n");
  const problems = [];
  if (inputs.some((input) => /testing/.test(input))) problems.push(`the bundle pulled in a testing file: ${inputs.join(", ")}`);
  if (/node:/.test(output)) problems.push("the bundle contains a node: import");
  if (!inputs.some((input) => input.includes("versioned/index.js"))) problems.push(`the bundle did not include versioned/index.js: ${inputs.join(", ")}`);
  must("browser esbuild bundle of /versioned", { status: problems.length === 0 ? 0 : 1, stderr: problems.join("\n") });
}

function jest(tarball) {
  const dir = project(
    "jest",
    { scripts: { test: "jest" } },
    tarball,
    ["jest@28.1.3", "ts-jest@28.0.8", "typescript@5.1.6", "@types/jest@28.1.8", "@types/node@20"],
  );
  writeFileSync(join(dir, "jest.config.js"), 'module.exports = { preset: "ts-jest", testEnvironment: "node" };\n');
  writeFileSync(
    join(dir, "tsconfig.json"),
    `${JSON.stringify({ compilerOptions: { strict: true, module: "CommonJS", moduleResolution: "node", esModuleInterop: true, skipLibCheck: false, types: ["jest", "node"] } }, null, 2)}\n`,
  );
  writeFileSync(
    join(dir, "kit.test.ts"),
    `import { createStore, versionedModel, isVersionedModelError } from "@cameronmcefee/mcefeekit/versioned";
import { checkGoldenFiles } from "@cameronmcefee/mcefeekit/versioned/testing";

const issues: string[] = [];
const store = createStore({ report: (issue) => issues.push(issue.code) });
const model = versionedModel({
  name: "Item",
  store,
  versions: [
    { version: 0, parse: (v: unknown) => v as { title: string } },
    { version: 1, parse: (v: unknown) => v as { name: string } },
  ],
  upgrades: [(v0: { title: string }) => ({ name: v0.title })],
});

test("loads and upgrades", () => {
  expect(model.load({ title: "Soup" }, "a.json")).toEqual({ name: "Soup" });
});

test("refuses a newer version without reporting it", () => {
  expect(() => model.load({ version: 9 }, "b.json")).toThrow(/newer/);
  expect(issues).toEqual([]);
  try { model.load({ version: 9 }, "b.json"); } catch (error) { expect(isVersionedModelError(error)).toBe(true); }
});

test("refuses an invalid version and reports it once", () => {
  for (let i = 0; i < 3; i += 1) {
    expect(() => model.load({ version: "x" }, "c.json")).toThrow();
  }
  expect(issues).toEqual(["invalid_version"]);
});

test("the golden helper loads under Jest", () => {
  expect(() => checkGoldenFiles({ model, dir: "no-such-dir" })).toThrow(/fixture directory/);
});
`,
  );
  must("jest 28 + ts-jest", run(join(dir, "node_modules", ".bin", "jest"), [], { cwd: dir }));
}

function pnpm(tarball) {
  const dir = join(work, "pnpm");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "package.json"), `${JSON.stringify({ name: "pnpm-consumer", private: true, type: "module", dependencies: { "@cameronmcefee/mcefeekit": `file:${tarball}` } }, null, 2)}\n`);
  // Pinned to major 10 whatever pnpm is installed: that is the version the consumers run.
  const install = run("npx", ["--yes", "pnpm@10", "install", "--ignore-scripts"], { cwd: dir });
  if (!must("pnpm 10 install of the tarball", install)) return;
  const link = join(dir, "node_modules", "@cameronmcefee", "mcefeekit");
  must("pnpm install leaves dist in place", { status: existsSync(join(link, "dist", "esm", "versioned", "index.js")) && existsSync(join(link, "dist", "cjs", "versioned", "index.js")) ? 0 : 1, stderr: `no dist under ${link}` });
  writeFileSync(join(dir, "check.mjs"), 'import { createStore } from "@cameronmcefee/mcefeekit/versioned";\nif (typeof createStore !== "function") throw new Error("expected createStore to be a function");\n');
  must("pnpm-installed package imports", run(process.execPath, ["check.mjs"], { cwd: dir }));
}

function attw(tarball) {
  const result = run(join(root, "node_modules", ".bin", "attw"), [tarball, "--format", "ascii"], { cwd: root });
  must("attw on the packed tarball", result);
  if (result.status === 0) process.stdout.write(result.stdout);
}

const commands = { types, runtime, browser, jest, pnpm, attw };
const requested = process.argv[2];
if (requested === undefined || !(requested in commands)) {
  process.stderr.write(`consumers expected one of ${Object.keys(commands).join(", ")}, but received ${requested ?? "nothing"}.\n`);
  process.exit(2);
}
if (!existsSync(join(root, "dist", "esm", "versioned", "index.js"))) {
  process.stderr.write("consumers expected a build in dist/, but found none. Run \"node scripts/build.mjs\" first.\n");
  process.exit(2);
}
const tarball = pack();
process.stdout.write(`packed ${tarball} (version ${version}), working in ${work}\n`);
await commands[requested](tarball);
if (failures.length > 0) {
  process.stderr.write(`\n${failures.length} check${failures.length === 1 ? "" : "s"} failed:\n- ${failures.join("\n- ")}\n`);
  process.exit(1);
}

