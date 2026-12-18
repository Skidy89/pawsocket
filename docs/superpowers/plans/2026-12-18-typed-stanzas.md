# Typed Stanzas Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** TypeScript knows the attributes and children of every stanza the project handles.

**Architecture:** A generator parses WhatsApp Web's `WASmax*` modules from a wa-diff checkout into a small shape model, merges variants, and writes one types-only file. Hand-written helper types use that file to narrow `onNode`, `waitForNode`, `getChild`, `getChildren` and `query`.

**Tech Stack:** Bun 1.4, TypeScript 7.1, `acorn` 8 (already installed transitively; becomes a direct devDependency), `bun test`.

**Spec:** `docs/superpowers/specs/2026-12-18-typed-stanzas-design.md`

## Global Constraints

- wa-diff code is parsed as text, never executed or imported.
- The generated file has no runtime code. Runtime behaviour of existing functions doesn't change.
- Attributes stay strings; `if (!jid)`-style guards stay.
- Emit `type`, never `interface`: interfaces aren't assignable to `BinaryNode`'s index signature.
- The generator throws, naming the module, on anything it doesn't recognise.
- A stanza with no schema is a plain `BinaryNode`.
- `tsc` already fails on `dist/` and on the unused `handleNotification` (`src/Socket/messages/incoming.ts`). Add no other errors. Check with `node node_modules/typescript/bin/tsc --noEmit -p tsconfig.json | grep -v '^dist/'`.
- The working tree holds the owner's uncommitted work. Commit only if the owner has agreed, by explicit path, and never include their pending changes in a commit without asking.

## Review Focus

- A tag with no schema (`{ tag: "notification" }`): handler gets `BinaryNode`, no error. Task 4.
- A filter with several tags (`{ tag: ["message", "receipt"] }`): handler gets the union. Task 4.
- An attribute WhatsApp adds later, or one the schema lacks: readable by passing the node as `BinaryNode`. Task 4.
- A wrong or empty wa-diff path: the generator says so and leaves the existing output untouched. Task 3.
- Modules on one line as well as Prettier-formatted ones: same result. Task 1.

## File Structure

| File | Responsibility |
|---|---|
| `scripts/stanzas/shape.ts` | `Shape` model and merge rules |
| `scripts/stanzas/parse.ts` | one module root → `Shape` |
| `scripts/stanzas/emit.ts` | `Shape`s → TypeScript text |
| `scripts/gen-stanzas.ts` | root list, reading files, writing output |
| `src/utils/WABinary/stanzas.generated.ts` | generated types |
| `src/utils/WABinary/stanza-types.ts` | hand-written inference types |
| `tests/stanzas/*` | tests and fixture modules |

---

### Task 1: Shapes and incoming modules

**Files:** Create `scripts/stanzas/shape.ts`, `scripts/stanzas/parse.ts`, `tests/stanzas/parse-in.test.ts`, `tests/stanzas/fixtures/*.js`. Modify `package.json` (devDependency `acorn` `^8.19.2`).

**Interfaces — Produces:**

```ts
export interface Attr { optional: boolean; values: string[] | null } // null: any string
export interface Child { optional: boolean; shape: Shape }
export interface Shape { tag: string; attrs: Record<string, Attr>; children: Record<string, Child>; content: boolean } // content: has bytes or text
export const mergeAll: (a: Shape, b: Shape) => Shape; // both apply
export const mergeAny: (shapes: Shape[]) => Shape;    // one of them applies
export const asOptional: (s: Shape) => Shape;         // may not apply: every attr and child optional
export type LoadModule = (name: string) => string | undefined;
export const KNOWN_MISSING: ReadonlySet<string>; // only "WASmaxInMessageDeliverContentTypeTextOrReactionMixinGroup"
export const parseIncoming: (root: string, load: LoadModule) => Shape;
```

**Merge rules**

| | `mergeAll` | `mergeAny` |
|---|---|---|
| attr in both | optional only if both are; values intersect (`null` = no limit) | optional if either is; values unite (`null` wins) |
| attr in one | kept as is | becomes optional |
| child in both | recurse; optional only if both are | recurse; optional if either is |
| child in one | kept as is | becomes optional |
| `content` | or | or |

If an intersection is empty, use the union of the two value lists: the variants that conflict can't be told apart here.

**Reading a module.** A module is `__d(name, deps, function (t, n, r, o, a, i, l) {…}, n)`. Exports are `l.x = fn` (or `i.x` in enum modules), possibly inside a sequence expression. Start at the exported `parse*` function whose name ends the module name, with its first parameter bound to the root shape. Walk statements in order and track which variable holds which node. Any `o("Module").fn(...)`, including an aliased `(t = o("Module")).fn`, resolves to a helper:

| Helper | Effect |
|---|---|
| `assertTag(n, tag)` | sets `tag` |
| `attrString`, `attrInt`, `attrIntRange`, `attrStanzaId`, `attrCallId`, every `WASmaxParseJid.attr*` | required attr, any string |
| `attrStringEnum(n, name, Enum)` | required attr, values = the enum object's keys (what is on the wire) |
| `literal(helper, n, name, v)`, `literalJid(...)` | required attr; values `[String(v)]` if `v` is a literal, else any string |
| `optional(helper, n, ...)`, `optionalLiteral(helper, n, name, v)` | the same, optional |
| `flattenedChildWithTag(n, tag)` | required child; `.value` is that node |
| `optionalChild(n, tag)`, `optionalChildWithTag(n, tag, fn)` | optional child; `fn` describes it |
| `mapChildrenWithTag(n, tag, min, max, fn)`, `countChildrenWithTag`, `mapHomogeneousChildrenWithTag(n, tag, fn)` | child, optional when `min` is 0 or absent |
| `contentBytes`, `contentBytesRange`, `contentString`, `contentStringEnum`, `contentInt`, `literalContent` | `content` |
| `WASmaxParseReference.*` | none: reads the request we sent |
| `errorMixinDisjunction`, `voidSuccess`, `WAResultOrError.*` | none |
| call to a local function or another `WASmaxIn*` module's `parse*` | parse it on the same node, then merge |

**Required, optional or alternative.** For a result `x` of a local or mixin call:
- the function returns early on `!x.success`, or ends with `return x.success ? … : x`, or `return (x.success, x)`: `mergeAll`
- only used as `x.success ? x.value : null` or `x.success`: `mergeAll` with `asOptional`
- `if (x.success) return makeResult({ name, value })` chained to `errorMixinDisjunction`: an alternative; join all alternatives with `mergeAny`, then `mergeAll` the result

Skip a module in `KNOWN_MISSING`: it is one alternative or optional mixin fewer. Any other missing module throws.

- [ ] **Step 1: Write failing tests.** Copy these wa-diff modules unchanged into `tests/stanzas/fixtures/`: `WASmaxInEdgeEdgeRoutingRequest`, `WASmaxInMdSetRegRequest` with its dependencies `WASmaxInMdAESEncryptionMetadataMixin`, `WASmaxInMdBaseIQSetRequestMixin` and `WASmaxInMdEnums`, `WASmaxInStreamErrorConflictRequest`, and a small hand-made `WASmaxInTestChoiceRequest` with a two-way disjunction and one optional mixin. Assert:
  - edge routing: `tag` is `"ib"`; `attrs.from.values` equals `["s.whatsapp.net"]`; `edge_routing` → `routing_info` is required with `content: true`
  - pair-success: `device` requires `jid` and `lid`; `beta` is optional with values `["false", "true"]`; `biz` is an optional child with required `name`; `jurisdiction`, `device-identity` and `platform` are required
  - conflict: `code` is optional; `conflict` requires `type`, and its `reason` is optional
  - choice: an attr in one alternative is optional; literals from both are united; the optional mixin's attr is optional
  - a module using `o("WASmaxParseUtils").attrBrandNew(e, "x")` throws with both the module name and `attrBrandNew`
  - a dependency that can't be loaded throws with its name
  - the edge routing source collapsed onto one line gives the same `Shape`
- [ ] **Step 2:** `bun test tests/stanzas/parse-in.test.ts`. Expected: FAIL, modules not found.
- [ ] **Step 3: Implement** both files.
- [ ] **Step 4:** Run it again. Expected: PASS.
- [ ] **Step 5: Commit** the new files and `package.json`/`bun.lock` (see Global Constraints).

### Task 2: Outgoing modules

**Files:** Modify `scripts/stanzas/parse.ts`. Create `tests/stanzas/parse-out.test.ts` and fixtures.

**Interfaces — Produces:** `export const parseOutgoing: (root: string, load: LoadModule) => Shape;` starting at the module's exported `make*` function.

| Form | Effect |
|---|---|
| `smax(tag, attrs \| null, ...children)` | a node; a string or number child, or an argument not known to be a node, is `content` |
| attr value: string literal, `S_WHATSAPP_NET` | required; values `[literal]` or `["s.whatsapp.net"]` |
| attr value: `generateId()`, `CUSTOM_STRING(x)`, `JID(x)`, `INT(x)` and other `WAWap` calls | required, any string |
| `OPTIONAL(f, x)`, `OPTIONAL_LITERAL(v, x)` | optional; any string, or `[v]` |
| `REPEATED_CHILD(fn, x, min, max)` | child described by `fn`, optional when `min` is 0 |
| `OPTIONAL_CHILD(fn, x)`, `HAS_OPTIONAL_CHILD(fn, x)` | optional child |
| `mergeStanzas(a, b)` | `mergeAll`; tag `smax$any` takes the other's tag |
| `optionalMerge(fn, node, args)` | `mergeAll` with `asOptional` |
| mixin group: `if (t.x) return mergeX(...)` chain ending in a throw | `mergeAny` of the branches |

`id` is always emitted as optional: `query()` fills it in.

- [ ] **Step 1: Write failing tests** with unchanged fixtures. Assert:
  - `WASmaxOutPassiveModeActiveIQRequest`: `type` is `["set"]`, `xmlns` is `["passive"]`, `to` is `["s.whatsapp.net"]`, `id` is optional, `active` is a required child
  - `WASmaxOutPreKeysSignedPreKeyMixin` merged onto an `iq`: `skey` has `id`, `value` and `signature`, the last with `content: true`
  - `WASmaxOutUnifiedSessionShareRequest`: `ib` → `unified_session` with required `id`
  - an unknown `WASmaxJsx` member throws with the module name
- [ ] **Step 2:** `bun test tests/stanzas/parse-out.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** `bun test tests/stanzas`. Expected: PASS.
- [ ] **Step 5: Commit.**

### Task 3: Emit the types file

**Files:** Create `scripts/stanzas/emit.ts`, `scripts/gen-stanzas.ts`, `tests/stanzas/emit.test.ts`, and the generated `src/utils/WABinary/stanzas.generated.ts`. Modify `package.json` (script `"stanzas:gen": "bun scripts/gen-stanzas.ts"`).

**Interfaces**
- Consumes: `Shape`, `parseIncoming`, `parseOutgoing`.
- Produces, in the generated file: one exported type per root, `IncomingStanza` (union of incoming roots) and `StanzaQuery` (union of `{ request: …; reply: … }`). It starts with a "generated, do not edit" comment, the wa-diff version and revision from `bundles.json`, and:

```ts
export type StanzaNode<T extends string, A, C = undefined> = { tag: T; attrs: A; content?: C };
```

- `emitStanzas(input: { version: string; incoming: [name: string, shape: Shape][]; queries: [name: string, request: Shape, reply: Shape][]; outgoing: [name: string, shape: Shape][] }): string`

**Emission rules:** children become `content?: (A | B)[]`; a node with `content` uses `Uint8Array | string`; a node with both uses the union of the two; no children and no content omits the parameter. Keys that aren't identifiers are quoted. Keys, values and union members are sorted, so regenerating gives small diffs.

**Roots** (type name ← module, without the `WASmaxIn`/`WASmaxOut` prefix):

| Incoming | |
|---|---|
| `SuccessStanza` | `LoginSuccessRequest` |
| `FailureStanza` | `LoginFailureRequest` |
| `PairDeviceStanza` | `MdSetToCompanionRequest` |
| `PairSuccessStanza` | `MdSetRegRequest` |
| `EdgeRoutingStanza` | `EdgeEdgeRoutingRequest` |
| `StreamErrorCodeStanza`, `StreamErrorConflictStanza`, `StreamErrorAckKickStanza`, `StreamErrorBadMacStanza`, `StreamErrorPingKickStanza`, `StreamErrorXmlStanza` | `StreamErrorCodeRequest`, `…ConflictRequest`, `…AckKickRequest`, `…BadMacRequest`, `…PingKickRequest`, `…XMLNotWellFormedRequest` |
| `ServerPingStanza` | `PingsServerPingRequest` |
| `MessageStanza`, `PeerMessageStanza` | `MessageDeliverRegularRequest`, `MessageDeliverPeerRequest` |
| `ReceiptStanza`, `PeerReceiptStanza` | `ReceiptDeliverRequest`, `ReceiptDeliverPeerRequest` |

| Queries | Request | Reply |
|---|---|---|
| `SetPreKeys` | `PreKeysSetRequest` | `PreKeysSetResponseSuccess` |
| `PassiveActive` | `PassiveModeActiveIQRequest` | `PassiveModeActiveIQResponseSuccess` |
| `PassivePassive` | `PassiveModePassiveIQRequest` | `PassiveModePassiveIQResponseSuccess` |

Outgoing only: `UnifiedSessionStanza` ← `UnifiedSessionShareRequest`.

- [ ] **Step 1: Write failing tests:** exact text for one shape covering a literal union, an optional attr, the key `"key-index"`, an optional child and content; output is identical when the shape's keys are in another order; and running the script with a folder lacking `files/` exits non-zero, prints `No wa-diff files in <path>`, and doesn't change an existing output file.
- [ ] **Step 2:** `bun test tests/stanzas/emit.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** Build all the text before writing anything. Print the module name with any error.
- [ ] **Step 4:** `bun test tests/stanzas`. Expected: PASS.
- [ ] **Step 5: Generate from the real data.** `git clone --depth 1 https://github.com/vinikjkkj/wa-diff.git` into a temporary folder outside the repo, then `bun run stanzas:gen <folder>`. Expected: success. If a helper is unrecognised, add its rule and a fixture test; never skip it. Check that `MessageStanza` has `participant`, `notify`, `category`, `recipient` and an `enc` child whose `type` includes `msg`, `pkmsg` and `skmsg`. If one is missing, look for a parser bug first, then report it.
- [ ] **Step 6:** Run the Global Constraints `tsc` command. Expected: only the known `handleNotification` error.
- [ ] **Step 7: Commit.**

### Task 4: Typed helpers and router

**Files:** Create `src/utils/WABinary/stanza-types.ts`, `tests/stanzas/types.test-d.ts`, `tests/stanzas/router.test.ts`. Modify `src/utils/WABinary/binary-node.ts`, `src/utils/WABinary/index.ts`, `src/Socket/nodes/router.ts`, `src/Socket/socket.ts`.

**Interfaces — Produces** (these compiled together in an experiment on TypeScript 7.1.2):

```ts
type Kids<N> = N extends { content?: infer C }
  ? Extract<C, readonly unknown[]> extends readonly (infer K)[] ? K : never : never;
type IsPlain<N> = string extends (N extends { tag: infer T } ? T : never) ? true : false;
export type ChildTag<N> = IsPlain<N> extends true ? string
  : Kids<N> extends { tag: infer T extends string } ? T : never;
export type ChildOf<N, T> = IsPlain<N> extends true ? BinaryNode : Extract<Kids<N>, { tag: T }>;

type ByTag<T> = [Extract<IncomingStanza, { tag: T }>] extends [never] ? BinaryNode : Extract<IncomingStanza, { tag: T }>;
type ByAttrs<S, A> = S extends { attrs: infer SA }
  ? A extends { [K in keyof A]: K extends keyof SA ? SA[K] : never } ? S : never : never;
type ByChild<S, C> = S extends unknown ? (C extends ChildTag<S> ? S : never) : never;
type Tags<F> = F extends { tag: infer T } ? (T extends readonly (infer U)[] ? U : T) : string;
type S1<F> = string extends Tags<F> ? BinaryNode : ByTag<Tags<F>>;
type S2<F> = F extends { attrs: infer A }
  ? S1<F> extends infer S ? (IsPlain<S> extends true ? S : ByAttrs<S, A>) : never : S1<F>;
type S3<F> = F extends { child: infer C }
  ? S2<F> extends infer S ? (IsPlain<S> extends true ? S : ByChild<S, C>) : never : S2<F>;
/** what a filter lets through; a plain BinaryNode when there is no schema */
export type Matched<F> = [S3<F>] extends [never] ? BinaryNode : S3<F>;

type Reply<N> = N extends { attrs: { xmlns: infer X }; content: readonly (infer K)[] }
  ? StanzaQuery extends infer P
    ? P extends { request: { attrs: { xmlns: X } } & infer R; reply: infer Y }
      ? K extends { tag: infer T } ? (T extends ChildTag<R> ? Y : never) : never : never : never : never;
export type ReplyTo<N> = [Reply<N>] extends [never] ? BinaryNode : Reply<N>;

// binary-node.ts
getChildren<N extends BinaryNode>(node: N | undefined): ChildOf<N, ChildTag<N>>[]
getChildren<N extends BinaryNode, T extends ChildTag<N>>(node: N | undefined, tag: T): ChildOf<N, T>[]
getChild<N extends BinaryNode, T extends ChildTag<N>>(node: N | undefined, tag: T): ChildOf<N, T> | undefined

// NodeRouter.on / once and Socket.onNode, as overloads in this order
on<N extends BinaryNode>(matcher: (node: BinaryNode) => node is N, handler: (node: N) => void | Promise<void>, options?): () => void
on<const F extends NodeFilter>(matcher: F, handler: (node: Matched<F>) => void | Promise<void>, options?): () => void
on(matcher: NodeMatcher, handler: NodeHandler, options?): () => void
// waitFor / waitForNode: the same three forms, returning Promise<N>, Promise<Matched<F>>, Promise<BinaryNode>

// Socket
query<const N extends { tag: string; attrs: Readonly<Record<string, string>>; content?: unknown }>(node: N & BinaryNode, timeoutMs?): Promise<ReplyTo<N>>
```

`getChild` always includes `undefined`, even for a required child: the server may not send it. If `const` inference makes `content` readonly and `N & BinaryNode` rejects it, take `node: N` and cast once inside `query`. Because pre-key requests share `xmlns: "encrypt"`, a request whose children match no schema must give `BinaryNode`, not `SetPreKeys`' reply.

- [ ] **Step 1: Write the type tests** in `types.test-d.ts`, with `@ts-expect-error` on each misuse:
  - `{ tag: "success" }`: `attrs["t"]` is `string`; `attrs["tt"]` is an error
  - `{ tag: "iq", attrs: { type: "get", xmlns: "urn:xmpp:ping" } }`: `attrs.xmlns` is `"urn:xmpp:ping"`
  - `{ tag: "iq", child: "pair-success" }`: `getChild(getChild(n, "pair-success"), "device")?.attrs.jid` is `string | undefined`; `"pair-sucess"` is an error
  - `{ tag: ["message", "receipt"] }`: `n.tag` is `"message" | "receipt"`
  - `{ tag: "notification" }` gives `BinaryNode`; any attribute and child tag is allowed
  - a typed node assigned to a `BinaryNode` variable allows `attrs["brand_new"]`
  - a type-guard matcher gives the guarded type; a boolean predicate gives `BinaryNode`
  - every `IncomingStanza` is assignable to `BinaryNode`
  - `query` with `xmlns: "passive"` and child `active` gives the `PassiveActive` reply; with `xmlns: "encrypt"` and child `count` gives `BinaryNode`
- [ ] **Step 2: Write runtime tests** in `router.test.ts` pinning today's behaviour: filters by tag, tag list, attrs and child; `once` fires once; `waitFor` resolves, and rejects after its timeout; one handler throwing doesn't stop the next; `getChildren` with and without a tag. Run `bun test tests/stanzas/router.test.ts`. Expected: PASS before any change.
- [ ] **Step 3:** Run the `tsc` command. Expected: errors in `types.test-d.ts`.
- [ ] **Step 4: Implement** the types and signatures, leaving function bodies' behaviour alone.
- [ ] **Step 5:** Run `tsc` and `bun test tests/stanzas`. Expected: no errors in `types.test-d.ts`, all tests pass. Errors in handler files are fixed in Task 5; list them.
- [ ] **Step 6: Commit** the new files; ask before committing files that hold the owner's pending changes.

### Task 5: Use the types in the handlers

**Files:** Modify `src/Socket/handlers/{ib,stream,success}.ts`, `src/Socket/login/{pair-device,pair-success,pairing}.ts`, `src/Socket/messages/incoming.ts`, and `readme.md`.

**Interfaces — Consumes:** the generated stanza types and Task 4's signatures.

- [ ] **Step 1: Write failing type tests** in `types.test-d.ts`: `isPairDeviceIq`, `isPairSuccessIq`, `isPrivateMessage` and `isGroupMessage` narrow a `BinaryNode` to `PairDeviceStanza`, `PairSuccessStanza`, `MessageStanza` and `MessageStanza`.
- [ ] **Step 2:** Run `tsc`. Expected: errors on those four.
- [ ] **Step 3: Make the four matchers type guards** (`node is …`) with unchanged conditions, and give handler parameters their stanza type: `EdgeRoutingStanza`, `FailureStanza`, `Extract<IncomingStanza, { tag: "stream:error" }>`, `SuccessStanza`, `PairDeviceStanza`, `PairSuccessStanza`, `MessageStanza`. Keep every runtime guard. Public event payloads (`node`, `IncomingMessage.stanza`) stay `BinaryNode`. Don't touch `handleNotification` or `messages/private.ts`, which nothing imports.
- [ ] **Step 4:** Run `tsc` and `bun test`. Expected: only the known `handleNotification` error; all tests pass. If a handler reads something the schema lacks, report it: it is either a parser gap or a real bug. Don't cast it away.
- [ ] **Step 5: Document** in `readme.md`, in a few lines: what the types give you, `bun run stanzas:gen <path to wa-diff>`, how to add a root, and that types don't validate what the server sends.
- [ ] **Step 6:** Ask the owner to run `_live.ts` once. It uses their real account, so don't run it for them.
- [ ] **Step 7: Commit,** asking first as in Task 4.
