import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";

import { root } from "./flavors.mjs";

// App bundles import /versioned, so it must never reach Node. Only import
// specifiers and type references count: a comment may say "node:".
const nodeSpecifier = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)["'](?:node:[^"']*|fs|path|os|util|child_process|crypto|buffer|stream|url)["']/;
const nodeTypes = /\/\/\/\s*<reference\s+(?:types|lib)=["'](?:node|[^"']*node[^"']*)["']|\bimport\(["']node:/;

describe("the /versioned build needs no Node", () => {
  for (const flavor of ["esm", "cjs"]) {
    for (const file of ["index.js", "index.d.ts"]) {
      const path = join(root, "dist", flavor, "versioned", file);
      it(`${flavor}/versioned/${file} imports nothing from node`, () => {
        const text = readFileSync(path, "utf8");
        assert.doesNotMatch(text, nodeSpecifier, `${path} imports a Node module`);
        assert.doesNotMatch(text, nodeTypes, `${path} references Node types`);
        assert.doesNotMatch(text, /\bimport\s+[^;]*["']\.\/testing(?:\.js)?["']|\brequire\(["']\.\/testing/, `${path} reaches the testing helper`);
      });
    }
    it(`${flavor}/versioned/testing.d.ts references no Node types`, () => {
      const text = readFileSync(join(root, "dist", flavor, "versioned", "testing.d.ts"), "utf8");
      assert.doesNotMatch(text, nodeSpecifier);
      assert.doesNotMatch(text, nodeTypes);
      assert.doesNotMatch(text, /\b(?:Buffer|NodeJS|ReadStream|Dirent|PathLike)\b/);
    });
  }

  it("the check itself catches an import (self-test)", () => {
    assert.match('import { readFileSync } from "node:fs";', nodeSpecifier);
    assert.match('const fs = require("node:fs");', nodeSpecifier);
    assert.match('/// <reference types="node" />', nodeTypes);
    assert.doesNotMatch("// the node: prefix is mentioned in a comment", nodeSpecifier);
  });
});
