/**
 * Why a load, save, or definition was refused. These strings are stable API.
 * `newer_version` is thrown but not reported: the app should catch it and ask
 * the person to update.
 */
export type VersionedModelErrorCode = "not_object" | "invalid_version" | "newer_version" | "older_version" | "kind_mismatch" | "parse_failed" | "upgrade_failed" | "invalid_definition" | "invalid_store" | "save_not_object" | "save_reserved_key" | "unsupported_value";
/**
 * Everything this package throws. Match on `name` and `code`, not `instanceof`:
 * the ESM and CommonJS builds each have their own class, so an error thrown by
 * one build is not an `instanceof` the other.
 */
export declare class VersionedModelError extends Error {
    readonly code: VersionedModelErrorCode;
    /** The error a failing `parse` or upgrade step threw, when there was one. */
    readonly cause: unknown;
    /** Set when the store's `report` function threw while reporting this error. */
    reportFailure: unknown;
    constructor(code: VersionedModelErrorCode, message: string, cause?: unknown);
}
/** Whether `value` is a `VersionedModelError` from either build of this package. */
export declare function isVersionedModelError(value: unknown): value is VersionedModelError;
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
export type VersionedIssue = (IssueBase & {
    readonly code: "not_object";
}) | (IssueBase & {
    readonly code: "invalid_version";
}) | (IssueBase & {
    readonly code: "newer_version";
    readonly newestVersion: number;
}) | (IssueBase & {
    readonly code: "older_version";
    readonly oldestVersion: number;
}) | (IssueBase & {
    readonly code: "kind_mismatch";
    readonly expectedKind: string;
    readonly arrivedKind: string;
}) | (IssueBase & {
    readonly code: "parse_failed";
    readonly cause: unknown;
}) | (IssueBase & {
    readonly code: "upgrade_failed";
    readonly fromVersion: number;
    readonly toVersion: number;
    readonly cause: unknown;
});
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
export declare function createStore(options: CreateStoreOptions): VersionedStore;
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
    ...infer Rest
] ? readonly [(previous: From) => To, ...UpgradesOf<readonly [To, ...Rest]>] : readonly [];
type LastOf<Ts extends readonly unknown[]> = Ts extends readonly [...unknown[], infer Last] ? Last : never;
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
export declare function versionedModel<Ts extends readonly [unknown, ...unknown[]]>(options: VersionedModelOptions<Ts>): VersionedModel<LastOf<Ts>>;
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
export declare function canonicalStringify(value: unknown): string;
export {};
