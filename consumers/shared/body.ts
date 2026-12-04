// The body of every consumer cell's check. `scripts/consumers.mjs` puts the
// right imports on top: ES module syntax, or `import x = require()` for the
// CommonJS cells, where `verbatimModuleSyntax` forbids ES module syntax.
// Compiled, never run.

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Expect<T extends true> = T;
type NotAny<T> = 0 extends 1 & T ? false : true;

interface V0 {
  title: string;
}
interface V1 {
  name: string;
}
interface V2 {
  name: string;
  tags: string[];
}

// A zod schema's parse takes an optional second argument; this stands in for it.
const parse =
  <T>() =>
  (value: unknown, _params?: { readonly path?: string }): T =>
    value as T;

const store = createStore({
  report: (issue) => {
    type IssueIsTyped = Expect<Equal<typeof issue, VersionedIssue>>;
    if (issue.code === "newer_version") {
      const newest: number = issue.newestVersion;
      void newest;
    }
    if (issue.code === "upgrade_failed") {
      const from: number = issue.fromVersion;
      void from;
    }
    const model: string = issue.model;
    void model;
    return void (0 as unknown as IssueIsTyped);
  },
});
type StoreIsTyped = Expect<NotAny<typeof store>>;

const inboxItem = versionedModel({
  name: "InboxItem",
  store,
  versions: [
    { version: 0, parse: parse<V0>() },
    { version: 1, parse: parse<V1>() },
    { version: 2, parse: parse<V2>() },
  ],
  upgrades: [(v0: V0): V1 => ({ name: v0.title }), (v1: V1): V2 => ({ ...v1, tags: [] })],
});

const loaded = inboxItem.load({}, "inbox/a.json");
type LoadIsCurrent = Expect<Equal<typeof loaded, V2>>;
type LoadIsNotAny = Expect<NotAny<typeof loaded>>;
type ModelIsTyped = Expect<Equal<typeof inboxItem, VersionedModel<V2>>>;
const bytes: string = inboxItem.save({ name: "Soup", tags: [] });

// @ts-expect-error save takes the current version, not an older one
inboxItem.save({ title: "Soup" });

versionedModel({
  name: "MissingStep",
  store,
  versions: [
    { version: 0, parse: parse<V0>() },
    { version: 1, parse: parse<V1>() },
    { version: 2, parse: parse<V2>() },
  ],
  // @ts-expect-error a missing step: three versions need two upgrades
  upgrades: [(v0: V0): V1 => ({ name: v0.title })],
});

versionedModel({
  name: "WrongStep",
  store,
  versions: [
    { version: 0, parse: parse<V0>() },
    { version: 1, parse: parse<V1>() },
  ],
  // @ts-expect-error a wrong-typed step: the first step must take V0
  upgrades: [(v1: V1): V1 => v1],
});

versionedModel({
  name: "WrongResult",
  store,
  versions: [
    { version: 0, parse: parse<V0>() },
    { version: 1, parse: parse<V1>() },
  ],
  // @ts-expect-error a wrong-typed step: the first step must return V1
  upgrades: [(v0: V0): V0 => v0],
});

versionedModel({
  name: "ExtraStep",
  store,
  versions: [{ version: 0, parse: parse<V0>() }],
  // @ts-expect-error one version needs no steps
  upgrades: [(v0: V0): V0 => v0],
});

const only = versionedModel({
  name: "Only",
  store,
  versions: [{ version: 1, parse: parse<V1>() }],
  upgrades: [],
});
type OnlyIsCurrent = Expect<Equal<ReturnType<typeof only.load>, V1>>;

const golden = (): void => {
  const result = checkGoldenFiles({ model: inboxItem, dir: "Fixtures/InboxItem" });
  const files: readonly string[] = result.files;
  void files;
};
const canonical: string = canonicalStringify({ a: 1 });
