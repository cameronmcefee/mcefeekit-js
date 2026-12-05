// This file must stay free of `node:` imports and Node types: it ships in app
// bundles, and `npm run check:browser-types` compiles it with no Node typings.

/**
 * Why a load, save, or definition was refused. These strings are stable API.
 * `newer_version` is thrown but not reported: the app should catch it and ask
 * the person to update.
 */
export type VersionedModelErrorCode =
  | "not_object"
  | "invalid_version"
  | "newer_version"
  | "older_version"
  | "kind_mismatch"
  | "parse_failed"
  | "upgrade_failed"
  | "invalid_definition"
  | "invalid_store"
  | "save_not_object"
  | "save_reserved_key"
  | "unsupported_value";

/**
 * Everything this package throws. Match on `name` and `code`, not `instanceof`:
 * the ESM and CommonJS builds each have their own class, so an error thrown by
 * one build is not an `instanceof` the other.
 */
export class VersionedModelError extends Error {
  readonly code: VersionedModelErrorCode;
  /** The error a failing `parse` or upgrade step threw, when there was one. */
  readonly cause: unknown;
  /** Set when the store's `report` function threw while reporting this error. */
  reportFailure: unknown;

  constructor(code: VersionedModelErrorCode, message: string, cause?: unknown) {
    super(message);
    this.name = "VersionedModelError";
    this.code = code;
    this.cause = cause;
  }
}

/** Whether `value` is a `VersionedModelError` from either build of this package. */
export function isVersionedModelError(value: unknown): value is VersionedModelError {
  return (
    value instanceof Error &&
    value.name === "VersionedModelError" &&
    typeof (value as { code?: unknown }).code === "string"
  );
}

interface IssueBase {
  /** The model's `name`. */
  readonly model: string;
  /** Where the value came from, as the caller passed it to `load`. */
  readonly location: string;
  /**
   * The version that arrived: a number when it was a whole number at or above
   * 0, otherwise a short description such as `"2" (a string)`.
   */
  readonly arrivedVersion: number | string;
  /** The same text the thrown error carries: what was expected, what arrived, and where. */
  readonly message: string;
}

/**
 * What `report` receives. Switch on `code`. `load` throws `newer_version` too,
 * but never reports it: catch it and ask the person to update.
 */
export type VersionedIssue =
  | (IssueBase & { readonly code: "not_object" })
  | (IssueBase & { readonly code: "invalid_version" })
  | (IssueBase & { readonly code: "newer_version"; readonly newestVersion: number })
  | (IssueBase & { readonly code: "older_version"; readonly oldestVersion: number })
  | (IssueBase & {
      readonly code: "kind_mismatch";
      readonly expectedKind: string;
      readonly arrivedKind: string;
    })
  | (IssueBase & { readonly code: "parse_failed"; readonly cause: unknown })
  | (IssueBase & {
      readonly code: "upgrade_failed";
      readonly fromVersion: number;
      readonly toVersion: number;
      readonly cause: unknown;
    });

/**
 * Whether `load` hands an issue to `report`. A file from a newer build is a
 * person who hasn't updated, not a defect, so reporting it would only add noise
 * to the error tracker; the app catches `newer_version` and asks them to update.
 * A `Record` over every code makes a new issue code decide, or fail to compile.
 */
const reportedCodes: Record<VersionedIssue["code"], boolean> = {
  not_object: true,
  invalid_version: true,
  newer_version: false,
  older_version: true,
  kind_mismatch: true,
  parse_failed: true,
  upgrade_failed: true,
};

/** A distributive `Omit`, so the discriminated union survives. */
type WithoutMessage<T> = T extends unknown ? Omit<T, "message"> : never;

export interface VersionedStore {
  /**
   * Reports an issue once per model and arrived version for the life of this
   * store. A `report` function that throws never replaces the error the caller
   * is about to throw.
   */
  report(issue: VersionedIssue): void;
}

export interface CreateStoreOptions {
  /** Where problems go, such as a call into Sentry. */
  readonly report: (issue: VersionedIssue) => void;
}

/**
 * Build one store per app and pass it to every model, so a refusal always has
 * somewhere to go and repeats in one launch are sent once.
 */
export function createStore(options: CreateStoreOptions): VersionedStore {
  const report: unknown = options?.report;
  if (typeof report !== "function") {
    throw new VersionedModelError(
      "invalid_store",
      `createStore expected options.report to be a function, but received ${describe(report)}.`,
    );
  }
  const reported = new Set<string>();
  return {
    report(issue) {
      const key = `${issue.model}\u0000${String(issue.arrivedVersion)}`;
      if (reported.has(key)) return;
      reported.add(key);
      // Reporting failures are collected by the caller; see `refuse`.
      (report as (issue: VersionedIssue) => void)(issue);
    },
  };
}

export interface VersionEntry<T> {
  /** Written here rather than taken from array position, so a gap can't hide. */
  readonly version: number;
  /** Any `(unknown) => T`, such as a zod schema's `parse`. */
  readonly parse: (value: unknown) => T;
}

type EntriesOf<Ts extends readonly unknown[]> = {
  readonly [K in keyof Ts]: VersionEntry<Ts[K]>;
};

/** One step per neighboring pair, so a missing or mismatched step fails to compile. */
type UpgradesOf<Ts extends readonly unknown[]> = Ts extends readonly [
  infer From,
  infer To,
  ...infer Rest,
]
  ? readonly [(previous: From) => To, ...UpgradesOf<readonly [To, ...Rest]>]
  : readonly [];

type LastOf<Ts extends readonly unknown[]> = Ts extends readonly [...unknown[], infer Last]
  ? Last
  : never;

export interface VersionedModelOptions<Ts extends readonly [unknown, ...unknown[]]> {
  readonly name: string;
  /** The `kind` every file of version 1 and later must carry, where the format has one. */
  readonly kind?: string;
  readonly store: VersionedStore;
  readonly versions: readonly [...EntriesOf<Ts>];
  readonly upgrades: UpgradesOf<Ts>;
}

export interface VersionedModel<Current> {
  readonly name: string;
  readonly kind: string | undefined;
  readonly currentVersion: number;
  /** Every shipped version, oldest first. The golden-file helper reads these. */
  readonly entries: readonly VersionEntry<unknown>[];
  /**
   * Takes the parsed JSON value, upgrades it to the current version, and
   * returns it, or reports and throws (a `newer_version` throws without
   * reporting, so the app can ask the person to update). A bare array or scalar is version 0. `location` names the file or column.
   */
  load(value: unknown, location: string): Current;
  /** Canonical bytes of `value` at the current version, as text. */
  save(value: Current): string;
  /**
   * Canonical bytes of `value` as it was saved at `version`. Version 0 is the
   * legacy shape: it gets no `version` key and may be any JSON value, such as a
   * bare array. The golden-file helper uses this.
   */
  saveAt(version: number, value: unknown): string;
}

export function versionedModel<Ts extends readonly [unknown, ...unknown[]]>(
  options: VersionedModelOptions<Ts>,
): VersionedModel<LastOf<Ts>> {
  const { name, kind, store } = options;
  // Callers get tuple types; the checks below also guard plain JavaScript callers.
  const entries = options.versions as unknown as readonly VersionEntry<unknown>[];
  const upgrades = options.upgrades as unknown as readonly ((previous: unknown) => unknown)[];

  const define = (problem: string): never => {
    throw new VersionedModelError(
      "invalid_definition",
      `versionedModel ${describe(name)} expected ${problem}.`,
    );
  };
  if (typeof name !== "string" || name === "") {
    define(`a non-empty name, but received ${describe(name)}`);
  }
  if (kind !== undefined && (typeof kind !== "string" || kind === "")) {
    define(`kind to be a non-empty string when given, but received ${describe(kind)}`);
  }
  if (typeof (store as { report?: unknown } | undefined)?.report !== "function") {
    define(`a store from createStore, but received ${describe(store)}`);
  }
  if (!Array.isArray(entries) || entries.length === 0) {
    define(`versions to be a non-empty array, but received ${describe(entries)}`);
  }
  const first = entries[0]?.version as number;
  entries.forEach((entry, index) => {
    if (!Number.isSafeInteger(entry?.version) || entry.version < 0) {
      define(`versions[${index}].version to be a whole number at or above 0, but received ${describe(entry?.version)}`);
    }
    if (typeof entry.parse !== "function") {
      define(`versions[${index}].parse to be a function, but received ${describe(entry.parse)}`);
    }
    if (entry.version !== first + index) {
      define(
        `version numbers to run from ${first} without a gap, but versions[${index}] is ${entry.version} where ${first + index} belongs`,
      );
    }
  });
  if (!Array.isArray(upgrades) || upgrades.length !== entries.length - 1) {
    define(
      `${entries.length - 1} upgrade step${entries.length - 1 === 1 ? "" : "s"} for ${entries.length} version${entries.length === 1 ? "" : "s"}, but received ${Array.isArray(upgrades) ? upgrades.length : describe(upgrades)}`,
    );
  }
  upgrades.forEach((step, index) => {
    if (typeof step !== "function") {
      define(`upgrades[${index}] to be a function, but received ${describe(step)}`);
    }
  });

  const oldest = first;
  const newest = first + entries.length - 1;

  const refuse = (
    issue: WithoutMessage<VersionedIssue>,
    expected: string,
    arrived: string,
    location: string,
    cause?: unknown,
  ): never => {
    const message = `${name} expected ${expected}, but received ${arrived}, in ${location}.`;
    const error = new VersionedModelError(issue.code, message, cause);
    if (reportedCodes[issue.code]) {
      try {
        store.report({ ...issue, message } as VersionedIssue);
      } catch (reportFailure) {
        error.reportFailure = reportFailure;
      }
    }
    throw error;
  };

  // Version 0 is the shape from before this scheme, so it never carries `kind`:
  // only `version` 1 and later have it written, stripped, and checked.
  const reservedKeys = (version: number | undefined): readonly string[] =>
    kind === undefined || version === undefined || version < 1 ? ["version"] : ["version", "kind"];

  const writeEnvelope = (version: number | undefined, value: unknown): string => {
    // Version 0 is the shape from before versioning, which may be a bare array or
    // scalar; every later version is an object with `version` in it.
    if (version !== undefined && !isPlainObject(value)) {
      throw new VersionedModelError(
        "save_not_object",
        `${name} expected an object to save, but received ${describe(value)}. Wrap a bare array or scalar in an object, such as { items: […] }.`,
      );
    }
    if (version === undefined && !isPlainObject(value)) return canonicalStringify(value);
    for (const reserved of reservedKeys(version)) {
      if (Object.prototype.hasOwnProperty.call(value, reserved)) {
        throw new VersionedModelError(
          "save_reserved_key",
          `${name} expected a model without a "${reserved}" key, because save writes it, but received one that has it.`,
        );
      }
    }
    // Both guards above leave only plain objects here.
    const envelope = copyOwn(value as Record<string, unknown>);
    if (version !== undefined) {
      defineOwn(envelope, "version", version);
      if (kind !== undefined && version >= 1) defineOwn(envelope, "kind", kind);
    }
    return canonicalStringify(envelope);
  };

  return {
    name,
    kind,
    currentVersion: newest,
    entries,
    load(value, location) {
      // A bare array or scalar saved before versioning has no place for a
      // `version` key, so it is version 0. Only what JSON can't hold is refused here.
      if (!holdsInJson(value)) {
        return refuse(
          { code: "not_object", model: name, location, arrivedVersion: describe(value) },
          "a value JSON can hold",
          describe(value),
          location,
        );
      }
      const isObject = isPlainObject(value);
      const hasVersion = isObject && Object.prototype.hasOwnProperty.call(value, "version");
      const rawVersion = hasVersion ? (value as { version: unknown }).version : 0;
      if (typeof rawVersion !== "number" || !Number.isSafeInteger(rawVersion) || rawVersion < 0) {
        return refuse(
          { code: "invalid_version", model: name, location, arrivedVersion: describe(rawVersion) },
          "version to be a whole number at or above 0",
          describe(rawVersion),
          location,
        );
      }
      const version = rawVersion;

      // A version 0 body reaches its `parse` as it arrived, apart from an explicit
      // `version` key: its `kind` and legacy markers such as `format` are its own.
      const body = isObject ? copyWithout(value as Record<string, unknown>, reservedKeys(version)) : value;

      if (kind !== undefined && version >= 1) {
        const arrivedKind = (value as { kind?: unknown }).kind;
        if (arrivedKind !== kind) {
          return refuse(
            {
              code: "kind_mismatch",
              model: name,
              location,
              arrivedVersion: version,
              expectedKind: kind,
              arrivedKind: describe(arrivedKind),
            },
            `kind ${describe(kind)}`,
            `kind ${describe(arrivedKind)}`,
            location,
          );
        }
      }
      if (version > newest) {
        return refuse(
          { code: "newer_version", model: name, location, arrivedVersion: version, newestVersion: newest },
          `version ${oldest}–${newest} (this build reads up to ${newest})`,
          `version ${version}, which is newer`,
          location,
        );
      }
      if (version < oldest) {
        return refuse(
          { code: "older_version", model: name, location, arrivedVersion: version, oldestVersion: oldest },
          `version ${oldest}–${newest} (the oldest this build keeps is ${oldest})`,
          hasVersion
            ? `version ${version}, which is older`
            : isObject
              ? "no version key, which reads as version 0"
              : `${describe(value)}, which reads as version 0`,
          location,
        );
      }

      let index = version - oldest;
      let current: unknown;
      try {
        current = entries[index]!.parse(body);
      } catch (cause) {
        return refuse(
          { code: "parse_failed", model: name, location, arrivedVersion: version, cause },
          `a valid version ${version} ${name}`,
          `a value its parse rejected (${describeError(cause)})`,
          location,
          cause,
        );
      }
      while (index < entries.length - 1) {
        const from = oldest + index;
        try {
          current = upgrades[index]!(current);
        } catch (cause) {
          return refuse(
            {
              code: "upgrade_failed",
              model: name,
              location,
              arrivedVersion: version,
              fromVersion: from,
              toVersion: from + 1,
              cause,
            },
            `the step from version ${from} to ${from + 1} to succeed`,
            `a value it rejected (${describeError(cause)})`,
            location,
            cause,
          );
        }
        index += 1;
      }
      return current as LastOf<Ts>;
    },
    save(value) {
      return writeEnvelope(newest, value);
    },
    saveAt(version, value) {
      return writeEnvelope(version === 0 ? undefined : version, value);
    },
  };
}

/**
 * The one text form this package writes, and a Swift counterpart can write too, so a
 * golden file compares byte for byte:
 * - keys sorted by UTF-16 code unit at every level;
 * - two-space indent, `": "` after a key, one element per line, `{}` and `[]`
 *   when empty, and a single trailing newline;
 * - strings and numbers as `JSON.stringify` writes them, with `-0` as `0`.
 * It refuses what JSON can't hold instead of dropping it: `NaN`, infinities,
 * `undefined`, functions, symbols, bigints, and objects with `toJSON`.
 */
export function canonicalStringify(value: unknown): string {
  return `${write(value, "$", "", [])}\n`;
}

function write(value: unknown, path: string, indent: string, ancestors: unknown[]): string {
  if (value === null) return "null";
  switch (typeof value) {
    case "boolean":
      return value ? "true" : "false";
    case "string":
      return JSON.stringify(value);
    case "number":
      if (!Number.isFinite(value)) {
        return unsupported(path, `a finite number, but received ${String(value)}`);
      }
      // `JSON.stringify` already writes -0 as 0.
      return JSON.stringify(value);
    case "object":
      break;
    default:
      return unsupported(path, `a JSON value, but received ${describe(value)}`);
  }
  const object = value as object;
  if (typeof (object as { toJSON?: unknown }).toJSON === "function") {
    return unsupported(path, "a plain value, but received an object with toJSON");
  }
  if (ancestors.includes(object)) {
    return unsupported(path, "a tree, but received an object that contains itself");
  }
  const inner = `${indent}  `;
  ancestors.push(object);
  try {
    if (Array.isArray(object)) {
      if (object.length === 0) return "[]";
      const lines: string[] = [];
      for (let index = 0; index < object.length; index += 1) {
        if (!(index in object)) {
          return unsupported(`${path}[${index}]`, "a JSON value, but received an empty array slot");
        }
        lines.push(`${inner}${write(object[index], `${path}[${index}]`, inner, ancestors)}`);
      }
      return `[\n${lines.join(",\n")}\n${indent}]`;
    }
    if (Object.prototype.toString.call(object) !== "[object Object]") {
      return unsupported(path, `a plain object, but received ${describe(object)}`);
    }
    const keys = Object.keys(object).sort();
    if (keys.length === 0) return "{}";
    const lines = keys.map((key) => {
      const child = (object as Record<string, unknown>)[key];
      return `${inner}${JSON.stringify(key)}: ${write(child, `${path}.${key}`, inner, ancestors)}`;
    });
    return `{\n${lines.join(",\n")}\n${indent}}`;
  } finally {
    ancestors.pop();
  }
}

function unsupported(path: string, expected: string): never {
  throw new VersionedModelError(
    "unsupported_value",
    `canonicalStringify expected ${expected}, at ${path}.`,
  );
}

// What a JSON parser can produce. `load` takes parsed JSON, so anything else
// is a caller bug and is reported rather than guessed at.
function holdsInJson(value: unknown): boolean {
  if (value === null) return true;
  switch (typeof value) {
    case "string":
    case "boolean":
      return true;
    case "number":
      return Number.isFinite(value);
    case "object":
      return Array.isArray(value) || isPlainObject(value);
    default:
      return false;
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  // Not `instanceof Object`: values built in another realm, such as a Jest
  // sandbox, have a different `Object`.
  return Object.prototype.toString.call(value) === "[object Object]";
}

// JSON.parse creates `__proto__` as an own data property, and plain assignment
// would turn it into a prototype change, so keys are always defined, never assigned.
function defineOwn(target: Record<string, unknown>, key: string, value: unknown): void {
  Object.defineProperty(target, key, { value, enumerable: true, writable: true, configurable: true });
}

function copyOwn(source: Record<string, unknown>): Record<string, unknown> {
  return copyWithout(source, []);
}

function copyWithout(source: Record<string, unknown>, omit: readonly string[]): Record<string, unknown> {
  const copy: Record<string, unknown> = {};
  for (const key of Object.keys(source)) {
    if (!omit.includes(key)) defineOwn(copy, key, source[key]);
  }
  return copy;
}

/** A short, bounded description of a value, safe to put in an error or report. */
function describe(value: unknown): string {
  if (value === null) return "null";
  if (value === undefined) return "undefined";
  if (Array.isArray(value)) return "an array";
  switch (typeof value) {
    case "string": {
      const shown = value.length > 40 ? `${value.slice(0, 40)}…` : value;
      return `${JSON.stringify(shown)} (a string)`;
    }
    case "number":
    case "boolean":
    case "bigint":
      return `${String(value)} (a ${typeof value === "bigint" ? "bigint" : typeof value})`;
    case "function":
      return "a function";
    case "symbol":
      return "a symbol";
    default:
      return Object.prototype.toString.call(value) === "[object Object]"
        ? "an object"
        : Object.prototype.toString.call(value);
  }
}

function describeError(cause: unknown): string {
  const text = cause instanceof Error ? cause.message : describe(cause);
  return text.length > 200 ? `${text.slice(0, 200)}…` : text;
}
