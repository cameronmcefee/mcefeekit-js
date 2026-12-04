import type { VersionedModel } from "./index.js";
export interface CheckGoldenFilesOptions {
    readonly model: VersionedModel<unknown>;
    /** The model's fixture directory, such as `Fixtures/InboxItem`. */
    readonly dir: string;
}
export interface GoldenFilesResult {
    /** The file names that were checked. */
    readonly files: readonly string[];
}
/** Thrown with every problem found, not only the first. */
export declare class GoldenFilesError extends Error {
    readonly problems: readonly string[];
    constructor(problems: readonly string[]);
}
/**
 * Checks `dir` against `model`, then throws a `GoldenFilesError` listing every
 * failure:
 * - every file's version has an entry, and every entry has a file;
 * - every file parses as its own version and re-serializes byte for byte
 *   (a `v0.json` as a legacy file with no `version` key);
 * - every file loads and upgrades to the current version.
 */
export declare function checkGoldenFiles(options: CheckGoldenFilesOptions): GoldenFilesResult;
