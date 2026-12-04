import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";

import { root } from "./flavors.mjs";

const { scripts = {} } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));

// Installing by git tag makes npm run these in a clone and install every
// devDependency first. The package ships a committed build, so none may exist.
// `build` is not an npm lifecycle name, but pacote treats it as a reason to
// build a git dependency, so it is banned too.
const lifecycle = ["preinstall", "install", "postinstall", "prepublish", "prepare", "prepack", "postpack", "build"];
const banned = lifecycle.flatMap((name) => [name, `pre${name}`, `post${name}`]);

describe("package.json scripts", () => {
  it("has no script that npm or pacote runs on install, pack, or git dependencies", () => {
    const found = Object.keys(scripts).filter((name) => banned.includes(name));
    assert.deepEqual(found, [], `expected no lifecycle-named scripts, but found ${found.join(", ")}`);
  });

  it("the banned-name check itself catches a build script (self-test)", () => {
    assert.ok(banned.includes("build"));
    assert.ok(banned.includes("prebuild"));
    assert.ok(banned.includes("postprepare"));
  });
});
