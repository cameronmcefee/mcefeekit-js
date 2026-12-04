import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";

import { flavors, root } from "./flavors.mjs";

const fixtures = join(root, "test", "Fixtures", "Recipe");
const identity = (value) => value;
const scratch = mkdtempSync(join(tmpdir(), "mcefeekit-golden-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

// A copy of the passing fixtures that a test can break one way.
function copyFixtures(label) {
  const dir = join(scratch, label);
  cpSync(fixtures, dir, { recursive: true });
  return dir;
}

for (const { name: flavor, versioned, testing } of flavors) {
  const { createStore, versionedModel } = versioned;
  const { checkGoldenFiles, GoldenFilesError } = testing;

  // v0 has `title`; v1 renames it to `name`. Both are strict about unknown keys,
  // so a field a decoder silently stopped reading shows as a byte difference.
  function recipe(overrides = {}) {
    return versionedModel({
      name: "Recipe",
      kind: "recipe",
      store: createStore({ report: () => {} }),
      versions: [
        { version: 0, parse: (value) => ({ title: value.title, notes: value.notes }) },
        { version: 1, parse: (value) => ({ name: value.name, servings: value.servings }) },
      ],
      upgrades: [(v0) => ({ name: v0.title, servings: 1 })],
      ...overrides,
    });
  }

  function failsWith(options, ...fragments) {
    assert.throws(
      () => checkGoldenFiles(options),
      (error) =>
        error instanceof GoldenFilesError &&
        error.name === "GoldenFilesError" &&
        fragments.every((fragment) => error.problems.some((problem) => problem.includes(fragment))),
    );
  }

  describe(`checkGoldenFiles (${flavor})`, () => {
    it("passes for files that match their versions, including an extra file for one version", () => {
      const { files } = checkGoldenFiles({ model: recipe(), dir: fixtures });
      assert.deepEqual(files, ["v0.json", "v1-copying.json", "v1.json"]);
    });

    it("fails for a file whose version has no entry", () => {
      const dir = copyFixtures(`${flavor}-extra`);
      writeFileSync(join(dir, "v2.json"), '{\n  "kind": "recipe",\n  "name": "A",\n  "version": 2\n}\n');
      failsWith({ model: recipe(), dir }, "v2.json", "has no version 2");
    });

    it("fails for an entry with no file", () => {
      const dir = copyFixtures(`${flavor}-missing`);
      rmSync(join(dir, "v0.json"));
      failsWith({ model: recipe(), dir }, "v0.json", "at least one file");
    });

    it("fails when only the extra file for a version is left", () => {
      const dir = copyFixtures(`${flavor}-only-extra`);
      rmSync(join(dir, "v1.json"));
      rmSync(join(dir, "v1-copying.json"));
      failsWith({ model: recipe(), dir }, "v1.json", "at least one file");
    });

    it("fails for a name that is not v<N>.json", () => {
      const dir = copyFixtures(`${flavor}-name`);
      writeFileSync(join(dir, "vlatest.json"), "{}\n");
      failsWith({ model: recipe(), dir }, "vlatest.json", "a name like");
    });

    it("fails when a file does not re-serialize byte for byte", () => {
      const dir = copyFixtures(`${flavor}-bytes`);
      writeFileSync(join(dir, "v1.json"), JSON.stringify(JSON.parse(readFileSync(join(dir, "v1.json"), "utf8"))));
      failsWith({ model: recipe(), dir }, "v1.json", "canonical re-serialization");
    });

    it("fails when a file has CRLF line endings", () => {
      const dir = copyFixtures(`${flavor}-crlf`);
      const text = readFileSync(join(dir, "v1.json"), "utf8").replaceAll("\n", "\r\n");
      writeFileSync(join(dir, "v1.json"), text);
      failsWith({ model: recipe(), dir }, "v1.json", "canonical re-serialization");
    });

    it("fails when a field the parse stopped reading is still in the file", () => {
      const dir = copyFixtures(`${flavor}-dropped`);
      writeFileSync(join(dir, "v1.json"), '{\n  "kind": "recipe",\n  "name": "Soup",\n  "servings": 4,\n  "stale": true,\n  "version": 1\n}\n');
      failsWith({ model: recipe(), dir }, "v1.json", "canonical re-serialization");
    });

    it("fails when a file does not load and upgrade to the current version", () => {
      const dir = copyFixtures(`${flavor}-upgrade`);
      const model = recipe({
        upgrades: [
          () => {
            throw new Error("step is broken");
          },
        ],
      });
      failsWith({ model, dir }, "v0.json", "load and upgrade", "step is broken");
    });

    it("fails when the parse for a file's own version throws", () => {
      const dir = copyFixtures(`${flavor}-parse`);
      const model = recipe({
        versions: [
          { version: 0, parse: identity },
          {
            version: 1,
            parse: () => {
              throw new Error("no good");
            },
          },
        ],
      });
      failsWith({ model, dir }, "v1.json", "parse to accept it");
    });

    it("fails for a v1 file that lacks its version or carries the wrong one", () => {
      const dir = copyFixtures(`${flavor}-version`);
      writeFileSync(join(dir, "v1.json"), '{\n  "kind": "recipe",\n  "name": "A",\n  "servings": 1\n}\n');
      failsWith({ model: recipe(), dir }, 'expected "version": 1');
    });

    it("fails for a v0 file that carries a version key", () => {
      const dir = copyFixtures(`${flavor}-v0-version`);
      writeFileSync(join(dir, "v0.json"), '{\n  "title": "Soup",\n  "version": 0\n}\n');
      failsWith({ model: recipe(), dir }, "v0.json", "no \"version\" key");
    });

    it("keeps a version 0 file's own kind field, in decode and re-serialization", () => {
      const dir = copyFixtures(`${flavor}-v0-kind`);
      writeFileSync(join(dir, "v0.json"), '{\n  "kind": "legacy",\n  "title": "Soup"\n}\n');
      const model = recipe({
        versions: [
          { version: 0, parse: (value) => ({ kind: value.kind, title: value.title }) },
          { version: 1, parse: (value) => ({ name: value.name, servings: value.servings }) },
        ],
        upgrades: [(v0) => ({ name: v0.title, servings: 1 })],
      });
      checkGoldenFiles({ model, dir });
    });

    describe("a bare array as the legacy file", () => {
      // v0 is a bare array of titles; v1 wraps it.
      function library(overrides = {}) {
        return versionedModel({
          name: "Library",
          store: createStore({ report: () => {} }),
          versions: [
            { version: 0, parse: (value) => value },
            { version: 1, parse: (value) => ({ items: value.items }) },
          ],
          upgrades: [(titles) => ({ items: titles })],
          ...overrides,
        });
      }

      function libraryDir(label, v0) {
        const dir = join(scratch, `${flavor}-${label}`);
        mkdirSync(dir, { recursive: true });
        writeFileSync(join(dir, "v0.json"), v0);
        writeFileSync(join(dir, "v1.json"), '{\n  "items": [\n    "Soup"\n  ],\n  "version": 1\n}\n');
        return dir;
      }

      it("accepts an array v0.json that round-trips byte for byte", () => {
        const dir = libraryDir("array", '[\n  "Soup",\n  "Stew"\n]\n');
        assert.deepEqual(checkGoldenFiles({ model: library(), dir }).files, ["v0.json", "v1.json"]);
      });

      it("accepts a scalar v0.json", () => {
        checkGoldenFiles({ model: library(), dir: libraryDir("scalar", '"Soup"\n') });
      });

      it("fails an array v0.json that is not canonical", () => {
        failsWith({ model: library(), dir: libraryDir("array-bytes", '["Soup","Stew"]\n') }, "v0.json", "canonical re-serialization");
      });

      it("fails an array v0.json that no longer loads", () => {
        const model = library({
          upgrades: [
            () => {
              throw new Error("cannot wrap");
            },
          ],
        });
        failsWith({ model, dir: libraryDir("array-load", '[\n  "Soup"\n]\n') }, "v0.json", "cannot wrap");
      });

      it("still needs a v1 file to be an object", () => {
        const dir = libraryDir("v1-array", '[\n  "Soup"\n]\n');
        writeFileSync(join(dir, "v1.json"), "[]\n");
        failsWith({ model: library(), dir }, "v1.json", "expected a JSON object");
      });
    });

    it("fails for a v1 file with the wrong kind", () => {
      const dir = copyFixtures(`${flavor}-kind`);
      writeFileSync(join(dir, "v1.json"), '{\n  "kind": "other",\n  "name": "A",\n  "servings": 1,\n  "version": 1\n}\n');
      failsWith({ model: recipe(), dir }, "v1.json");
    });

    it("fails for invalid JSON and for a missing directory", () => {
      const dir = copyFixtures(`${flavor}-json`);
      writeFileSync(join(dir, "v0.json"), "{ nope");
      failsWith({ model: recipe(), dir }, "v0.json", "valid JSON");
      failsWith({ model: recipe(), dir: join(scratch, "missing") }, "fixture directory");
    });

    it("lists every problem at once, not only the first", () => {
      const dir = copyFixtures(`${flavor}-many`);
      rmSync(join(dir, "v0.json"));
      writeFileSync(join(dir, "v9.json"), "{}\n");
      assert.throws(
        () => checkGoldenFiles({ model: recipe(), dir }),
        (error) => error.problems.length === 2 && error.message.includes("2 checks"),
      );
    });
  });
}
