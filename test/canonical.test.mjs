import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { flavors, root } from "./flavors.mjs";

const input = readFileSync(`${root}/conformance/input.json`, "utf8");
const expected = readFileSync(`${root}/conformance/canonical.json`, "utf8");

for (const { name, versioned } of flavors) {
  const { canonicalStringify } = versioned;

  describe(`canonicalStringify (${name})`, () => {
    it("writes the conformance input as exactly the conformance bytes", () => {
      assert.equal(canonicalStringify(JSON.parse(input)), expected);
    });

    it("is stable when its own output is read and written again", () => {
      assert.equal(canonicalStringify(JSON.parse(expected)), expected);
    });

    it("sorts keys by UTF-16 code unit, not code point", () => {
      // U+1F600 is the pair D83D DE00, which sorts before U+FB01 as units.
      const text = canonicalStringify({ "\ufb01": 1, "😀": 2 });
      assert.ok(text.indexOf("😀") < text.indexOf("\ufb01"), text);
    });

    it("writes empty containers as {} and []", () => {
      assert.equal(canonicalStringify({ a: {}, b: [] }), '{\n  "a": {},\n  "b": []\n}\n');
      assert.equal(canonicalStringify({}), "{}\n");
      assert.equal(canonicalStringify([]), "[]\n");
    });

    it("writes -0 as 0", () => {
      assert.equal(canonicalStringify({ n: -0 }), '{\n  "n": 0\n}\n');
    });

    it("writes numbers as JSON.stringify does", () => {
      assert.equal(canonicalStringify([1e21, 1e-7, 1.0, 0.1, 100]), "[\n  1e+21,\n  1e-7,\n  1,\n  0.1,\n  100\n]\n");
    });

    it("writes lone surrogates as lowercase \\u escapes and leaves / and non-ASCII alone", () => {
      assert.equal(canonicalStringify("\ud800/é"), '"\\ud800/é"\n');
    });

    it("keeps a __proto__ key as data", () => {
      const value = JSON.parse('{"__proto__": {"x": 1}, "a": 2}');
      assert.equal(canonicalStringify(value), '{\n  "__proto__": {\n    "x": 1\n  },\n  "a": 2\n}\n');
      assert.equal({}.x, undefined);
    });

    const refusals = [
      ["NaN", NaN, "a finite number"],
      ["Infinity", Infinity, "a finite number"],
      ["-Infinity", -Infinity, "a finite number"],
      ["undefined", undefined, "a JSON value"],
      ["an undefined property", { a: undefined }, "a JSON value"],
      ["a function", () => 1, "a JSON value"],
      ["a symbol", Symbol("s"), "a JSON value"],
      ["a bigint", 1n, "a JSON value"],
      ["an object with toJSON", { toJSON: () => 1 }, "an object with toJSON"],
      ["a Date", new Date(0), "an object with toJSON"],
      ["a Map", new Map(), "a plain object"],
      ["an empty array slot", [1, , 3], "an empty array slot"],
      ["a cycle", (() => { const a = {}; a.a = a; return a; })(), "contains itself"],
    ];
    for (const [label, value, expectation] of refusals) {
      it(`refuses ${label}, naming what was expected and where`, () => {
        assert.throws(
          () => canonicalStringify({ field: [value] }),
          (error) =>
            error.name === "VersionedModelError" &&
            error.code === "unsupported_value" &&
            error.message.includes("expected") &&
            error.message.includes(expectation) &&
            error.message.includes("$.field[0]"),
        );
      });
    }
  });
}
