"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.checkGoldenFiles = exports.GoldenFilesError = void 0;
// A test helper for a model's `Fixtures/<Model>/v*.json` files. It uses only
// plain errors and never imports a test runner, so any runner can call it.
const node_fs_1 = require("node:fs");
const node_path_1 = require("node:path");
/** Thrown with every problem found, not only the first. */
class GoldenFilesError extends Error {
    constructor(problems) {
        super(`Golden files failed ${problems.length} check${problems.length === 1 ? "" : "s"}:\n- ${problems.join("\n- ")}`);
        this.name = "GoldenFilesError";
        this.problems = problems;
    }
}
exports.GoldenFilesError = GoldenFilesError;
const goldenName = /^v(0|[1-9][0-9]*)(?:-[A-Za-z0-9._-]+)?\.json$/;
/**
 * Checks `dir` against `model`, then throws a `GoldenFilesError` listing every
 * failure:
 * - every file's version has an entry, and every entry has a file;
 * - every file parses as its own version and re-serializes byte for byte
 *   (a `v0.json` as a legacy file with no `version` key);
 * - every file loads and upgrades to the current version.
 */
function checkGoldenFiles(options) {
    const { model, dir } = options;
    const problems = [];
    let names;
    try {
        names = (0, node_fs_1.readdirSync)(dir)
            .filter((name) => name.startsWith("v") && name.endsWith(".json"))
            .sort();
    }
    catch (error) {
        throw new GoldenFilesError([
            `${model.name} expected the fixture directory ${dir} to exist, but reading it failed (${error.message}).`,
        ]);
    }
    const covered = new Set();
    for (const name of names) {
        const match = goldenName.exec(name);
        const where = (0, node_path_1.join)(dir, name);
        if (match === null) {
            problems.push(`${where}: expected a name like v1.json or v1-copying.json, but received ${name}.`);
            continue;
        }
        const version = Number(match[1]);
        const entry = model.entries.find((candidate) => candidate.version === version);
        if (entry === undefined) {
            problems.push(`${where}: expected a version in ${model.name}'s entries (${model.entries.map((e) => e.version).join(", ")}), but ${model.name} has no version ${version}.`);
            continue;
        }
        covered.add(version);
        const text = (0, node_fs_1.readFileSync)(where, "utf8");
        let parsed;
        try {
            parsed = JSON.parse(text);
        }
        catch (error) {
            problems.push(`${where}: expected valid JSON, but parsing failed (${error.message}).`);
            continue;
        }
        // A version 0 file is the legacy shape, which may be a bare array or scalar.
        if (!isObject(parsed) && version !== 0) {
            problems.push(`${where}: expected a JSON object, but received ${Array.isArray(parsed) ? "an array" : parsed === null ? "null" : typeof parsed}.`);
            continue;
        }
        const hasVersion = isObject(parsed) && Object.prototype.hasOwnProperty.call(parsed, "version");
        if (version === 0) {
            if (hasVersion)
                problems.push(`${where}: expected no "version" key in a version 0 file, but it has one.`);
        }
        else if (!isObject(parsed) || parsed["version"] !== version) {
            problems.push(`${where}: expected "version": ${version}, but received ${JSON.stringify(isObject(parsed) ? parsed["version"] : parsed)}.`);
            continue;
        }
        // The file's own version, decoded without upgrading, then written back.
        const body = isObject(parsed)
            ? withoutKeys(parsed, model.kind === undefined || version === 0 ? ["version"] : ["version", "kind"])
            : parsed;
        let decoded;
        try {
            decoded = entry.parse(body);
        }
        catch (error) {
            problems.push(`${where}: expected version ${version}'s parse to accept it, but it threw (${error.message}).`);
            continue;
        }
        try {
            const rewritten = model.saveAt(version, decoded);
            if (rewritten !== text) {
                problems.push(`${where}: expected the file to equal its canonical re-serialization, but ${firstDifference(text, rewritten)}.`);
            }
        }
        catch (error) {
            problems.push(`${where}: expected the decoded value to serialize, but it threw (${error.message}).`);
        }
        try {
            model.load(parsed, where);
        }
        catch (error) {
            problems.push(`${where}: expected the file to load and upgrade to version ${model.currentVersion}, but it threw (${error.message}).`);
        }
    }
    for (const entry of model.entries) {
        if (!covered.has(entry.version)) {
            problems.push(`${(0, node_path_1.join)(dir, `v${entry.version}.json`)}: expected at least one file for ${model.name} version ${entry.version}, but none exists.`);
        }
    }
    if (problems.length > 0)
        throw new GoldenFilesError(problems);
    return { files: names };
}
exports.checkGoldenFiles = checkGoldenFiles;
function isObject(value) {
    return Object.prototype.toString.call(value) === "[object Object]";
}
// Defined, not assigned, so a `__proto__` key stays an own property.
function withoutKeys(source, omit) {
    const copy = {};
    for (const key of Object.keys(source)) {
        if (omit.includes(key))
            continue;
        Object.defineProperty(copy, key, { value: source[key], enumerable: true, writable: true, configurable: true });
    }
    return copy;
}
function firstDifference(actual, expected) {
    const actualLines = actual.split("\n");
    const expectedLines = expected.split("\n");
    const count = Math.max(actualLines.length, expectedLines.length);
    for (let index = 0; index < count; index += 1) {
        if (actualLines[index] !== expectedLines[index]) {
            return `line ${index + 1} is ${JSON.stringify(actualLines[index] ?? "(missing)")} where the canonical form has ${JSON.stringify(expectedLines[index] ?? "(missing)")}`;
        }
    }
    return "the bytes differ";
}
