import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { flavors, root } from "./flavors.mjs";

// `conformance/` is the contract shared with other languages, so it holds only
// values every implementation can load. `conformance/js-only/` has what only
// JavaScript strings and numbers can hold, and only these tests read it.
const pairs = [
  ["shared", "conformance"],
  ["js-only", "conformance/js-only"],
].map(([label, dir]) => ({
  label,
  input: readFileSync(`${root}/${dir}/input.json`, "utf8"),
  expected: readFileSync(`${root}/${dir}/canonical.json`, "utf8"),
}));

describe("the shared conformance pair holds only what Swift can load", () => {
  const shared = pairs[0];
  const strings = [];
  const walk = (value) => {
    if (typeof value === "string") strings.push(value);
    else if (Array.isArray(value)) value.forEach(walk);
    else if (value !== null && typeof value === "object") {
      for (const key of Object.keys(value)) {
        strings.push(key);
        walk(value[key]);
      }
    }
  };
  for (const text of [shared.input, shared.expected]) walk(JSON.parse(text));

  it("has no lone surrogate", () => {
    const lone = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;
    assert.deepEqual(strings.filter((string) => lone.test(string)), []);
  });

  it("has no two keys that are canonically equivalent", () => {
    const walkKeys = (value, found) => {
      if (Array.isArray(value)) value.forEach((item) => walkKeys(item, found));
      else if (value !== null && typeof value === "object") {
        const keys = Object.keys(value).map((key) => key.normalize("NFC"));
        assert.equal(new Set(keys).size, keys.length, `equivalent keys in ${keys.join(", ")}`);
        Object.values(value).forEach((item) => walkKeys(item, found));
      }
    };
    walkKeys(JSON.parse(shared.input));
  });

  it("has no integer a double can't hold exactly", () => {
    const literals = shared.input.match(/(?<![.\deE+-])\d{16,}(?![.\deE])/g) ?? [];
    assert.deepEqual(literals.filter((literal) => BigInt(literal) > 2n ** 53n), []);
  });
});

for (const { name, versioned } of flavors) {
  const { canonicalStringify } = versioned;

  describe(`canonicalStringify (${name})`, () => {
    for (const pair of pairs) {
      it(`writes the ${pair.label} conformance input as exactly the conformance bytes`, () => {
        assert.equal(canonicalStringify(JSON.parse(pair.input)), pair.expected);
      });

      it(`is stable when the ${pair.label} output is read and written again`, () => {
        assert.equal(canonicalStringify(JSON.parse(pair.expected)), pair.expected);
      });
    }

    it("keeps canonically equivalent keys apart, and rounds 2^53 + 1 as JSON.parse does", () => {
      const text = canonicalStringify({ "\u00e9": 1, "e\u0301": 2 });
      assert.match(text, /"\u00e9": 1/);
      assert.match(text, /"e\u0301": 2/);
      assert.equal(canonicalStringify(JSON.parse("9007199254740993")), "9007199254740992\n");
    });

    it("writes the numeric edge cases as JSON.stringify does", () => {
      assert.equal(
        canonicalStringify([0.000001, 1e20, 1.2345678901234568e20, 5e-324, 1.7976931348623157e308]),
        "[\n  0.000001,\n  100000000000000000000,\n  123456789012345680000,\n  5e-324,\n  1.7976931348623157e+308\n]\n",
      );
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
