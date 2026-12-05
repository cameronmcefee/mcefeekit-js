import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { flavors } from "./flavors.mjs";

for (const { name: flavor, versioned } of flavors) {
  const { createStore, versionedModel, isVersionedModelError } = versioned;

  const identity = (value) => value;

  // A recording store, so a refusal is an assertion.
  function recorder() {
    const issues = [];
    return { issues, store: createStore({ report: (issue) => issues.push(issue) }) };
  }

  // Three versions: v0 has `title`, v1 renames it to `name`, v2 adds `tags`.
  function inboxItem(store, extra = {}) {
    const upgradeCalls = [];
    const model = versionedModel({
      name: "InboxItem",
      store,
      versions: [
        { version: 0, parse: identity },
        { version: 1, parse: identity },
        { version: 2, parse: identity },
      ],
      upgrades: [
        (v0) => {
          upgradeCalls.push(0);
          return { name: v0.title };
        },
        (v1) => {
          upgradeCalls.push(1);
          return { ...v1, tags: [] };
        },
      ],
      ...extra,
    });
    return { model, upgradeCalls };
  }

  describe(`versionedModel definition (${flavor})`, () => {
    const { store } = recorder();
    const entry = (version) => ({ version, parse: identity });
    const define = (overrides) =>
      versionedModel({ name: "M", store, versions: [entry(0), entry(1)], upgrades: [identity], ...overrides });

    function refuses(overrides, fragment) {
      assert.throws(
        () => define(overrides),
        (error) =>
          error.name === "VersionedModelError" &&
          error.code === "invalid_definition" &&
          error.message.includes("expected") &&
          error.message.includes(fragment),
      );
    }

    it("accepts versions that run consecutively from a first number above 0", () => {
      const model = versionedModel({ name: "M", store, versions: [entry(3), entry(4)], upgrades: [identity] });
      assert.equal(model.currentVersion, 4);
    });

    it("throws when a version number is skipped", () => {
      refuses({ versions: [entry(0), entry(2)] }, "versions[1] is 2 where 1 belongs");
    });

    it("throws when version numbers repeat or run backward", () => {
      refuses({ versions: [entry(0), entry(0)] }, "versions[1] is 0 where 1 belongs");
      refuses({ versions: [entry(1), entry(0)] }, "versions[1] is 0 where 2 belongs");
    });

    it("throws when upgrades is not one shorter than versions", () => {
      refuses({ upgrades: [] }, "1 upgrade step for 2 versions, but received 0");
      refuses({ upgrades: [identity, identity] }, "but received 2");
    });

    it("throws when a version is not a whole number or parse is not a function", () => {
      refuses({ versions: [entry(0), entry(1.5)] }, "versions[1].version");
      refuses({ versions: [entry(-1), entry(0)] }, "versions[0].version");
      refuses({ versions: [entry(0), { version: 1 }] }, "versions[1].parse");
    });

    it("throws when versions is empty or the name or store is missing", () => {
      refuses({ versions: [], upgrades: [] }, "non-empty array");
      refuses({ name: "" }, "non-empty name");
      refuses({ store: undefined }, "a store from createStore");
    });

    it("throws when an upgrade step is not a function", () => {
      refuses({ upgrades: [null] }, "upgrades[0]");
    });

    it("throws when createStore gets no report function", () => {
      for (const options of [{}, { report: "x" }, undefined]) {
        assert.throws(
          () => createStore(options),
          (error) => error.code === "invalid_store" && error.message.includes("options.report"),
        );
      }
    });
  });

  describe(`load (${flavor})`, () => {
    it("upgrades a file with no version key as version 0, through every step", () => {
      const { store, issues } = recorder();
      const { model, upgradeCalls } = inboxItem(store);
      assert.deepEqual(model.load({ title: "Soup" }, "inbox/a.json"), { name: "Soup", tags: [] });
      assert.deepEqual(upgradeCalls, [0, 1]);
      assert.deepEqual(issues, []);
    });

    it("runs only the steps from the arrived version", () => {
      const { store } = recorder();
      const { model, upgradeCalls } = inboxItem(store);
      assert.deepEqual(model.load({ version: 1, name: "Soup" }, "x"), { name: "Soup", tags: [] });
      assert.deepEqual(upgradeCalls, [1]);
    });

    it("loads the current version without upgrading, and removes version before parse", () => {
      const { store } = recorder();
      let seen;
      const model = versionedModel({
        name: "M",
        store,
        versions: [{ version: 1, parse: (value) => (seen = value) }],
        upgrades: [],
      });
      model.load({ version: 1, a: 1 }, "x");
      assert.deepEqual(seen, { a: 1 });
    });

    it("hands version 0 its value untouched, legacy marker and all", () => {
      const { store } = recorder();
      let seen;
      const model = versionedModel({
        name: "M",
        store,
        versions: [{ version: 0, parse: (value) => (seen = value) }],
        upgrades: [],
      });
      model.load({ format: "recipe/0", kind: "legacy" }, "x");
      assert.deepEqual(seen, { format: "recipe/0", kind: "legacy" });
    });

    it("removes an explicit version 0 key before parse, like any other version", () => {
      const { store } = recorder();
      let seen;
      const model = versionedModel({
        name: "M",
        store,
        versions: [{ version: 0, parse: (value) => (seen = value) }],
        upgrades: [],
      });
      model.load({ version: 0, format: "recipe/0" }, "x");
      assert.deepEqual(seen, { format: "recipe/0" });
    });

    it("removes a declared kind before parse from version 1 on, and leaves a version 0 body as it arrived", () => {
      const { store } = recorder();
      const seen = [];
      const model = versionedModel({
        name: "M",
        kind: "recipe",
        store,
        versions: [
          { version: 0, parse: (value) => (seen.push(value), value) },
          { version: 1, parse: (value) => (seen.push(value), value) },
        ],
        upgrades: [identity],
      });
      model.load({ kind: "legacy-field", a: 1 }, "x");
      model.load({ version: 1, kind: "recipe", a: 1 }, "x");
      assert.deepEqual(seen, [{ kind: "legacy-field", a: 1 }, { a: 1 }]);
    });

    it("does not mutate the value it is given", () => {
      const { store } = recorder();
      const { model } = inboxItem(store);
      const input = { version: 2, name: "A", tags: [] };
      model.load(input, "x");
      assert.deepEqual(input, { version: 2, name: "A", tags: [] });
    });

    const refusals = [
      { label: "a string version", value: { version: "1" }, code: "invalid_version", arrived: '"1" (a string)' },
      { label: "a null version", value: { version: null }, code: "invalid_version", arrived: "null" },
      { label: "a boolean version", value: { version: true }, code: "invalid_version", arrived: "true (a boolean)" },
      { label: "a fractional version", value: { version: 1.5 }, code: "invalid_version", arrived: "1.5 (a number)" },
      { label: "a negative version", value: { version: -1 }, code: "invalid_version", arrived: "-1 (a number)" },
      { label: "undefined", value: undefined, code: "not_object", arrived: "undefined" },
      { label: "a function", value: () => 1, code: "not_object", arrived: "a function" },
      { label: "a Map", value: new Map(), code: "not_object", arrived: "[object Map]" },
      { label: "NaN", value: NaN, code: "not_object", arrived: "NaN (a number)" },
      { label: "a bigint", value: 1n, code: "not_object", arrived: "1 (a bigint)" },
    ];
    for (const { label, value, code, arrived, message = [] } of refusals) {
      it(`reports once and throws for ${label}`, () => {
        const { store, issues } = recorder();
        const { model } = inboxItem(store);
        assert.throws(
          () => model.load(value, "inbox/a.json"),
          (error) =>
            error.name === "VersionedModelError" &&
            error.code === code &&
            error.message.includes("in inbox/a.json") &&
            error.message.includes("expected") &&
            message.every((part) => error.message.includes(part)),
        );
        assert.equal(issues.length, 1);
        assert.equal(issues[0].code, code);
        assert.equal(issues[0].model, "InboxItem");
        assert.equal(issues[0].location, "inbox/a.json");
        assert.equal(issues[0].arrivedVersion, arrived);
        assert.match(issues[0].message, /^InboxItem expected /);
      });
    }

    it("throws a newer version without reporting it, so the app can ask the person to update", () => {
      const { store, issues } = recorder();
      const { model } = inboxItem(store);
      assert.throws(
        () => model.load({ version: 3 }, "inbox/a.json"),
        (error) =>
          error.name === "VersionedModelError" &&
          error.code === "newer_version" &&
          ["InboxItem expected", "this build reads up to 2", "received version 3", "in inbox/a.json"].every((part) =>
            error.message.includes(part),
          ),
      );
      assert.deepEqual(issues, []);
    });

    it("refuses a version older than the oldest kept, including a missing key", () => {
      const { store, issues } = recorder();
      const model = versionedModel({
        name: "M",
        store,
        versions: [
          { version: 1, parse: identity },
          { version: 2, parse: identity },
        ],
        upgrades: [identity],
      });
      assert.throws(() => model.load({ a: 1 }, "x"), (e) => e.code === "older_version" && e.message.includes("no version key"));
      assert.throws(() => model.load({ version: 0 }, "y"), (e) => e.code === "older_version");
      assert.equal(issues.length, 1, "both arrived as version 0, so one report");
      assert.equal(issues[0].oldestVersion, 1);
    });

    describe("a bare array or scalar saved before versioning", () => {
      // Version 0 is the whole array or scalar; the 0→1 step wraps it.
      function library(store) {
        const seen = [];
        const model = versionedModel({
          name: "Library",
          store,
          versions: [
            { version: 0, parse: (value) => (seen.push(value), value) },
            { version: 1, parse: identity },
          ],
          upgrades: [(items) => ({ items: Array.isArray(items) ? items : [items] })],
        });
        return { model, seen };
      }

      for (const [label, value, wrapped] of [
        ["an array", [{ a: 1 }, { a: 2 }], [{ a: 1 }, { a: 2 }]],
        ["an empty array", [], []],
        ["a string", "soup", ["soup"]],
        ["a number", 7, [7]],
        ["a boolean", false, [false]],
        ["null", null, [null]],
      ]) {
        it(`loads ${label} as version 0 and upgrades it through the wrapping step`, () => {
          const { store, issues } = recorder();
          const { model, seen } = library(store);
          assert.deepEqual(model.load(value, "lib.json"), { items: wrapped });
          assert.deepEqual(seen, [value], "parse saw it as it arrived");
          assert.deepEqual(issues, []);
        });
      }

      it("hands the same array to parse, not a copy that lost its shape", () => {
        const { store } = recorder();
        const { model, seen } = library(store);
        const value = [1, 2];
        model.load(value, "x");
        assert.equal(seen[0], value);
      });

      it("refuses an array as an older version when there is no version 0", () => {
        const { store, issues } = recorder();
        const model = versionedModel({ name: "M", store, versions: [{ version: 1, parse: identity }], upgrades: [] });
        assert.throws(
          () => model.load([1], "lib.json"),
          (e) => e.code === "older_version" && e.message.includes("an array") && e.message.includes("reads as version 0") && e.message.includes("lib.json"),
        );
        assert.throws(() => model.load("s", "lib.json"), (e) => e.code === "older_version");
        assert.equal(issues[0].code, "older_version");
      });

      it("never gives an array a version, even one that looks like a key", () => {
        const { store } = recorder();
        const { model } = library(store);
        const array = [1];
        array.version = 9;
        assert.equal(model.load(array, "x").items, array);
      });
    });

    it("accepts a missing key only as version 0", () => {
      const { store } = recorder();
      const model = versionedModel({
        name: "M",
        store,
        versions: [{ version: 1, parse: identity }],
        upgrades: [],
      });
      assert.throws(() => model.load({}, "x"), (e) => e.code === "older_version");
    });

    it("reports and throws when parse throws, keeping the cause", () => {
      const { store, issues } = recorder();
      const boom = new Error("bad field");
      const model = versionedModel({
        name: "M",
        store,
        versions: [
          { version: 0, parse: identity },
          {
            version: 1,
            parse: () => {
              throw boom;
            },
          },
        ],
        upgrades: [identity],
      });
      assert.throws(
        () => model.load({ version: 1 }, "f.json"),
        (e) => e.code === "parse_failed" && e.cause === boom && e.message.includes("bad field") && e.message.includes("f.json"),
      );
      assert.equal(issues[0].code, "parse_failed");
      assert.equal(issues[0].cause, boom);
    });

    it("reports and throws when an upgrade step throws, naming the step", () => {
      const { store, issues } = recorder();
      const boom = new Error("unknown format");
      const model = versionedModel({
        name: "M",
        store,
        versions: [
          { version: 0, parse: identity },
          { version: 1, parse: identity },
        ],
        upgrades: [
          () => {
            throw boom;
          },
        ],
      });
      assert.throws(
        () => model.load({ format: "x" }, "f.json"),
        (e) => e.code === "upgrade_failed" && e.cause === boom && e.message.includes("from version 0 to 1"),
      );
      assert.equal(issues[0].code, "upgrade_failed");
      assert.equal(issues[0].fromVersion, 0);
      assert.equal(issues[0].toVersion, 1);
    });

    it("keeps a __proto__ key as data when handing the value on", () => {
      const { store } = recorder();
      let seen;
      const model = versionedModel({
        name: "M",
        store,
        versions: [{ version: 1, parse: (value) => (seen = value) }],
        upgrades: [],
      });
      model.load(JSON.parse('{"version": 1, "__proto__": {"x": 1}}'), "x");
      assert.deepEqual(Object.keys(seen), ["__proto__"]);
      assert.equal({}.x, undefined);
    });
  });

  describe(`kind (${flavor})`, () => {
    function kinded(store) {
      return versionedModel({
        name: "Prep",
        kind: "recipe",
        store,
        versions: [
          { version: 0, parse: identity },
          { version: 1, parse: identity },
        ],
        upgrades: [identity],
      });
    }

    it("accepts a matching kind from version 1 on, and removes it before parse", () => {
      const { store, issues } = recorder();
      assert.deepEqual(kinded(store).load({ version: 1, kind: "recipe", a: 1 }, "x"), { a: 1 });
      assert.deepEqual(issues, []);
    });

    it("does not require a kind in a version 0 file", () => {
      const { store } = recorder();
      assert.deepEqual(kinded(store).load({ format: "recipe/0" }, "x"), { format: "recipe/0" });
    });

    it("reports and throws for the wrong kind or a missing one", () => {
      const { store, issues } = recorder();
      const model = kinded(store);
      assert.throws(
        () => model.load({ version: 1, kind: "shopping-list" }, "x.json"),
        (e) => e.code === "kind_mismatch" && e.message.includes('"recipe"') && e.message.includes('"shopping-list"') && e.message.includes("x.json"),
      );
      assert.equal(issues[0].expectedKind, "recipe");
      assert.equal(issues[0].arrivedKind, '"shopping-list" (a string)');
      assert.throws(() => model.load({ version: 1 }, "y.json"), (e) => e.code === "kind_mismatch" && e.message.includes("undefined"));
    });

    it("checks kind before refusing a newer version, so a wrong-kind file says so", () => {
      const { store } = recorder();
      assert.throws(() => kinded(store).load({ version: 9, kind: "other" }, "x"), (e) => e.code === "kind_mismatch");
    });
  });

  describe(`report (${flavor})`, () => {
    // Numeric arrived versions that are still reported: older than the oldest kept.
    const keepsFromThree = (store, name = "Kept") =>
      versionedModel({
        name,
        store,
        versions: [
          { version: 3, parse: identity },
          { version: 4, parse: identity },
        ],
        upgrades: [identity],
      });


    it("sends one report for many files that arrive at the same version", () => {
      const { store, issues } = recorder();
      const model = keepsFromThree(store);
      for (let index = 0; index < 40; index += 1) {
        assert.throws(() => model.load({ version: 1 }, `inbox/${index}.json`), (e) => e.code === "older_version");
      }
      assert.equal(issues.length, 1);
    });

    it("reports again for a different arrived version", () => {
      const { store, issues } = recorder();
      const model = keepsFromThree(store);
      for (const version of [1, 2, 1]) assert.throws(() => model.load({ version }, "x"));
      assert.deepEqual(issues.map((issue) => issue.arrivedVersion), [1, 2]);
    });

    it("dedupes per model, not across models", () => {
      const { store, issues } = recorder();
      for (const model of [keepsFromThree(store, "A"), keepsFromThree(store, "B"), keepsFromThree(store, "A")]) {
        assert.throws(() => model.load({ version: 1 }, "x"));
      }
      assert.deepEqual(issues.map((issue) => issue.model), ["A", "B"]);
    });

    it("dedupes per store, so a second store reports again", () => {
      const first = recorder();
      const second = recorder();
      for (const { store } of [first, second]) {
        assert.throws(() => keepsFromThree(store).load({ version: 1 }, "x"));
      }
      assert.equal(first.issues.length + second.issues.length, 2);
    });

    it("dedupes non-numeric arrived versions by their description", () => {
      const { store, issues } = recorder();
      const { model } = inboxItem(store);
      for (const value of [{ version: "x" }, { version: "x" }, { version: "y" }, undefined, undefined]) {
        assert.throws(() => model.load(value, "x"));
      }
      assert.equal(issues.length, 3, "x once, y once, undefined once");
    });

    it("never lets a throwing report replace the original error", () => {
      const reportFailure = new Error("sentry is down");
      const store = createStore({
        report: () => {
          throw reportFailure;
        },
      });
      const model = keepsFromThree(store);
      assert.throws(
        () => model.load({ version: 1 }, "x.json"),
        (e) => e.code === "older_version" && e.reportFailure === reportFailure,
      );
    });
  });

  describe(`save (${flavor})`, () => {
    it("writes canonical bytes with the current version", () => {
      const { store } = recorder();
      const { model } = inboxItem(store);
      assert.equal(model.save({ tags: ["b"], name: "Soup" }), '{\n  "name": "Soup",\n  "tags": [\n    "b"\n  ],\n  "version": 2\n}\n');
    });

    it("writes kind too, sorted like any other key", () => {
      const { store } = recorder();
      const { model } = inboxItem(store, { kind: "recipe" });
      assert.equal(model.save({ name: "A", tags: [] }), '{\n  "kind": "recipe",\n  "name": "A",\n  "tags": [],\n  "version": 2\n}\n');
    });

    it("round-trips through load", () => {
      const { store } = recorder();
      const { model } = inboxItem(store);
      const value = { name: "Soup", tags: ["a"] };
      assert.deepEqual(model.load(JSON.parse(model.save(value)), "x"), value);
    });

    for (const [label, value] of [["an array", [1]], ["a scalar", 3], ["null", null], ["a string", "s"]]) {
      it(`refuses ${label}, saying to wrap it in an object`, () => {
        const { store } = recorder();
        const { model } = inboxItem(store);
        assert.throws(
          () => model.save(value),
          (e) => e.code === "save_not_object" && e.message.includes("expected an object") && e.message.includes("Wrap"),
        );
      });
    }

    it("refuses a model that already has a version key, or a kind key when it declares a kind", () => {
      const { store } = recorder();
      const { model } = inboxItem(store);
      assert.throws(() => model.save({ version: 1 }), (e) => e.code === "save_reserved_key");
      const { model: kinded } = inboxItem(store, { kind: "k" });
      assert.throws(() => kinded.save({ kind: "other" }), (e) => e.code === "save_reserved_key");
    });

    it("does not treat kind as reserved at version 0, and writes none there", () => {
      const { store } = recorder();
      const { model } = inboxItem(store, { kind: "k" });
      assert.equal(model.saveAt(0, { kind: "legacy", title: "A" }), '{\n  "kind": "legacy",\n  "title": "A"\n}\n');
      assert.throws(() => model.saveAt(1, { kind: "legacy" }), (e) => e.code === "save_reserved_key");
      assert.throws(() => model.saveAt(0, { version: 0 }), (e) => e.code === "save_reserved_key");
    });

    it("a model whose only version is 0 saves its version and no kind, and may have a kind field of its own", () => {
      const { store } = recorder();
      const model = versionedModel({ name: "M", kind: "k", store, versions: [{ version: 0, parse: identity }], upgrades: [] });
      assert.equal(model.save({ kind: "own", a: 1 }), '{\n  "a": 1,\n  "kind": "own",\n  "version": 0\n}\n');
    });

    it("saveAt(0) writes any JSON value as the legacy shape, but save at version 1 or later needs an object", () => {
      const { store } = recorder();
      const { model } = inboxItem(store);
      assert.equal(model.saveAt(0, [1, { b: 2, a: 1 }]), '[\n  1,\n  {\n    "a": 1,\n    "b": 2\n  }\n]\n');
      assert.equal(model.saveAt(0, "s"), '"s"\n');
      assert.equal(model.saveAt(0, null), "null\n");
      assert.throws(() => model.saveAt(0, undefined), (e) => e.code === "unsupported_value");
      assert.throws(() => model.saveAt(1, [1]), (e) => e.code === "save_not_object");
    });

    it("saveAt writes version 0 as a legacy file with no version key", () => {
      const { store } = recorder();
      const { model } = inboxItem(store, { kind: "k" });
      assert.equal(model.saveAt(0, { title: "A" }), '{\n  "title": "A"\n}\n');
      assert.equal(model.saveAt(1, { name: "A" }), '{\n  "kind": "k",\n  "name": "A",\n  "version": 1\n}\n');
    });
  });

  describe(`errors (${flavor})`, () => {
    it("identifies this package's errors by name and code, from either build", () => {
      const { store } = recorder();
      const { model } = inboxItem(store);
      let caught;
      try {
        model.load({ version: 9 }, "x");
      } catch (error) {
        caught = error;
      }
      assert.ok(isVersionedModelError(caught));
      assert.ok(!isVersionedModelError(new Error("other")));
      const foreign = Object.assign(new Error("m"), { name: "VersionedModelError", code: "newer_version" });
      assert.ok(isVersionedModelError(foreign));
    });
  });
}
