# mcefeekit-js

A small JavaScript kit with no runtime dependencies. It ships ESM and CommonJS builds, and each part lives behind its own subpath, so nothing pulls in everything by accident. There is no root export.

- `@cameronmcefee/mcefeekit/versioned` — save and load models that carry a `version`, upgrade old files step by step, and refuse files from the future.
- `@cameronmcefee/mcefeekit/versioned/testing` — a golden-file test helper for those models. It uses `node:fs`, so keep it out of app bundles.

## Install

Install by tag. There is no registry and no token:

```sh
npm install github:cameronmcefee/mcefeekit-js#v1.2.0
pnpm add github:cameronmcefee/mcefeekit-js#v1.2.0
```

The built files are committed in each tag, so installing never runs a build. For that reason `package.json` has no `build`, `prepare`, `prepack`, or install scripts, which would make npm install every devDependency when it installs from git; a test asserts it. pnpm’s `onlyBuiltDependencies` setting and Node’s refusal to strip types inside `node_modules` don’t matter.

TypeScript 5.1 and later read the types under `moduleResolution` `node`, `node16`, `nodenext`, and `bundler`. For `node`, which ignores `exports`, the package maps each subpath with `typesVersions`.

## The saved format

- A model is a JSON object with a top-level integer `version`. The first versioned shape is 1.
- A file with no `version` key is version 0, the shape from before versioning. Its 0→1 step can be a no-op.
- A top-level array or scalar saved before versioning is version 0 too: with no place for a `version` key, it reaches the version 0 `parse` exactly as it arrived, and the 0→1 step wraps it in an object, such as `{ "version": 1, "items": […] }`. From version 1 on, a saved value is always an object.
- Every shipped version stays as its own type, with one upgrade step from N to N+1.
- `kind`, where a format has one, is written next to `version` from version 1 on and checked on load. Version 0 has none.

## Defining a model

```ts
import { createStore, versionedModel } from "@cameronmcefee/mcefeekit/versioned";

// Built once per app. `report` is required, so a store can't exist without
// saying where problems go; this package picks no Sentry SDK.
const store = createStore({
  report: (issue) => Sentry.captureMessage(issue.message, { extra: { issue } }),
});

const InboxItem = versionedModel({
  name: "InboxItem",
  store,
  versions: [
    { version: 0, parse: v0.parse }, // any (unknown) => T, such as a zod schema's parse
    { version: 1, parse: v1.parse },
  ],
  upgrades: [v0ToV1], // each typed (T[n]) => T[n+1]
});

InboxItem.load(json, "inbox/<uuid>.json"); // upgraded to the current version, or throws
InboxItem.save(item); // canonical text of { version: 1, … }, ending in a newline
```

- Types are inferred from `versions` and `upgrades`. A missing step, an extra step, or a step with the wrong types fails to compile on TypeScript’s strictest settings.
- The version number is written in each entry, not taken from its position. `versionedModel` throws at definition time when the numbers don’t run from the first without a gap, when `upgrades` isn’t one shorter than `versions`, or when `store`, a `parse`, or a step isn’t what it should be.
- `load` takes the parsed JSON value, so reading the file stays yours. It removes `version` (and `kind`) before handing the rest to that version’s `parse`, and `save` writes them back, so model types never carry them. A version 0 file has no `version` key, so its `parse` sees the value as it arrived, legacy markers included.
- `kind` is an option on the model: `versionedModel({ name, kind: "recipe", … })`. From version 1 on, `load` checks it (a mismatch is refused) and removes it with `version` before `parse`, and `save` writes it back. Version 0 never has a `kind` of its own: its `parse` sees the body exactly as it arrived, minus an explicit `version` key.
- `save` writes the canonical form below, and refuses a value that isn’t an object, or that already has a `version` key (or a `kind` key, when the model declares a kind).
- `store` and the other parts of a model are plain objects. There are no singletons, so tests pass in a store that records.

### What `load` refuses

Each refusal is thrown with what was expected, what arrived, and where, and all but `newer_version` are first reported through `store.report`:

| `code` | When |
| --- | --- |
| `not_object` | The value is one JSON can’t hold: `undefined`, a function, a symbol, a bigint, a non-finite number, or a non-plain object such as a `Map`. A bare array or scalar is not refused here; it is version 0. |
| `invalid_version` | `version` isn’t a whole number at or above 0: a string, `null`, a boolean, a fraction, a negative. Only a missing key means version 0. |
| `newer_version` | The version is newer than the newest entry. Thrown but never reported: it is a person who hasn’t updated, not a defect. Catch it and ask them to update. |
| `older_version` | The version is older than the oldest entry, including a missing key, a bare array, or a bare scalar when there is no version 0. |
| `kind_mismatch` | A version 1 or later file’s `kind` isn’t the model’s. |
| `parse_failed` | A version’s `parse` threw. |
| `upgrade_failed` | An upgrade step threw. |

The issue sent to `report` is a discriminated union, `VersionedIssue`, switched on `code`. Every issue has `model`, `location`, `arrivedVersion`, and `message`; some add fields such as `newestVersion` or `cause`.

A store reports each model and arrived version once, so 40 refused files send one report. A `report` function that throws never replaces the error being thrown; the error carries what `report` threw as `reportFailure`.

### Error codes

Everything this package throws is a `VersionedModelError` with a stable `name` of `"VersionedModelError"` and a `code`. The refusals above use their own codes. The rest:

| `code` | When |
| --- | --- |
| `invalid_definition` | `versionedModel` got versions with a gap, the wrong number of steps, or a missing name, store, or function. |
| `invalid_store` | `createStore` got no `report` function. |
| `save_not_object` | `save` of version 1 or later got an array, a scalar, or `null`. `saveAt(0, …)` accepts any JSON value. |
| `save_reserved_key` | `save` got a value that already has `version`, or `kind` for a model with a kind. |
| `unsupported_value` | `canonicalStringify` got something JSON can’t hold. |

Match on `name` and `code`, never `instanceof`: the ESM and CommonJS builds each have their own class, so an error thrown by one build fails `instanceof` in the other. `isVersionedModelError(value)` does the check for you.

## Canonical bytes

`save` and `canonicalStringify` write one text form, so a golden file compares byte for byte, and so a Swift counterpart can write the same bytes:

- Keys are sorted by UTF-16 code unit, at every level, with `version` and `kind` sorted like any other key.
- Two-space indent, `": "` between a key and its value, one element per line, `{}` and `[]` for empty containers, and a single trailing newline.
- Strings are escaped as `JSON.stringify` does. `/` and non-ASCII are written as is.
- Numbers are written as `JSON.stringify` does, and `-0` is written as `0`.
- It refuses what JSON can’t hold instead of dropping it: `NaN`, infinities, `undefined`, functions, symbols, bigints, and objects with `toJSON` (so a `Date` is refused too).

`conformance/input.json` has its keys deliberately out of order, and `conformance/canonical.json` is the exact bytes expected. Any other implementation can check its writer against the pair, so it holds only values every implementation can load. `conformance/js-only/` is the same kind of pair for what only JavaScript can hold: lone surrogates, keys that are canonically equivalent, and an integer past 2⁵³.

## Golden files

Keep saved files for each model in `Fixtures/<Model>/`: `v0.json`, `v1.json`, and so on, plus one extra file for each enum case or union arm that changes the shape, such as `v1-copying.json`. A `v1.json` carries its `version` and `kind`. A `v0.json` is a legacy file in canonical form with no `version` key, and may be any JSON value, such as a bare array, as long as it round-trips byte for byte through `saveAt(0, …)`.

```ts
import { checkGoldenFiles } from "@cameronmcefee/mcefeekit/versioned/testing";

// Inside any test runner. It throws a GoldenFilesError listing every problem.
test("InboxItem golden files", () => {
  checkGoldenFiles({ model: InboxItem, dir: "Fixtures/InboxItem" });
});
```

`checkGoldenFiles` works from the files, not the types, and checks that:

- every file’s version has an entry, and every entry has at least one file;
- every file parses as its own version and re-serializes byte for byte, so a field the type stopped reading, a renamed key, or a changed value type shows as a difference;
- every file loads and upgrades to the current version.

It never imports a test runner. Its failure is a `GoldenFilesError` with a `problems` array.

An added optional field that no file sets is invisible to these checks. Add a file that sets it.

### Keep `Fixtures/` out of formatters

Golden files are compared byte for byte, so a formatter that reformats one makes it fail, and a checkout that changes line endings does the same. Exclude `Fixtures/` from Prettier, Biome, ESLint’s formatting rules, and any editor format-on-save, and add this to `.gitattributes`:

```
*.json -text eol=lf
```

For Prettier, add `Fixtures/` to `.prettierignore`. For Biome, add it to `files.ignore` (or `files.includes` with a `!` pattern).

## Golden files are append-only

A file in `Fixtures/` that exists on the default branch must never change, because a changed old file hides a changed shape. Changing the shape means adding the next version’s file.

`scripts/append-only.mjs` fails when a pull request modifies, deletes, renames, or retypes any `**/Fixtures/**/v*.json` that exists on the base branch:

```sh
node node_modules/@cameronmcefee/mcefeekit/scripts/append-only.mjs --base origin/main
```

- It needs the base branch’s history. In CI, check out with `fetch-depth: 0`. An unresolvable `--base` exits with code 2, so a misconfigured job fails instead of passing.
- Exit codes: 0 all clear, 1 a golden file changed, 2 a usage or git problem.
- `--head <ref>` and `--cwd <dir>` are optional.
- A version that is on the default branch but hasn’t shipped yet is frozen too, a small price for a check with no judgment in it.

A repo can instead call the reusable workflow, which checks out the history and the script for you:

```yaml
jobs:
  golden-files:
    uses: cameronmcefee/mcefeekit-js/.github/workflows/append-only.yml@v1.2.0
    # Optional: a JSON array of runner labels. Defaults to ["ubuntu-latest"].
    with:
      runs-on: '["self-hosted", "macOS"]'
```

The workflow takes the script from the same commit as the workflow file, so the tag after the `@` is the only version to keep. It has `contents: read` permission only. The steps use only POSIX shell, `git`, and Node, so they run on Linux and macOS runners alike.

## Releasing

A tag is the release, and installing by tag means the tag must contain the built files.

1. Bump `version` in `package.json`, run `npm run build:dist`, and commit `package.json` and `dist/` together.
2. Run `node scripts/release.mjs <version>`, such as `1.0.0`. It tags `v<version>` locally only if the working tree is clean, `package.json`’s version equals the tag, the tag doesn’t exist yet, HEAD is on `origin/main`, the `ci.yml` run for HEAD on `main` is green (read with `gh run list`), and `dist/` equals a fresh build. It never moves a tag.
3. Push the tag: `git push origin v<version>`.
4. Before announcing a release, install the tag from a clean temp project with no credentials, with both npm and pnpm.

CI runs the same build-equals-committed check on every push, so a stale `dist/` fails before it can be tagged.

## Development

```sh
npm ci --ignore-scripts
npm run build:dist                      # dist/esm and dist/cjs
node --test test/*.test.mjs             # both builds
node scripts/check-dist.mjs             # committed dist equals a fresh build
npm run check:browser-types             # /versioned type-checks with no Node typings
node scripts/consumers.mjs types        # consumer cells under TypeScript 5.1.6, 6.0.3, and 7
node scripts/consumers.mjs runtime      # require() and import() from the installed tarball
node scripts/consumers.mjs browser      # esbuild browser bundle of /versioned
node scripts/consumers.mjs jest         # Jest 28 with ts-jest
node scripts/consumers.mjs pnpm         # pnpm 10 install, scripts ignored
node scripts/consumers.mjs attw         # @arethetypeswrong/cli on the tarball
```

The package pins TypeScript 5.1.6 for its own build, because the emitted `.d.ts` files must read under that version. The TypeScript 6 and 7 compilers are installed under aliases for the consumer checks only.
