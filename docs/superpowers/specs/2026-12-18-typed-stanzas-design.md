# Typed stanzas, generated from wa-diff

Status: design approved 2026-12-18. Items marked "builder's call" were settled while writing this up.

## Intent

`BinaryNode` is `{ tag: string; attrs: Record<string, string>; content? }`, so TypeScript can't say which
attributes or children a stanza has, and typos compile. We want the compiler to know what each stanza holds.

## Source

[`vinikjkkj/wa-diff`](https://github.com/vinikjkkj/wa-diff) extracts WhatsApp Web's modules daily, one file each
in `files/`. `WASmaxIn*` modules parse incoming stanzas and `WASmaxOut*` modules build outgoing ones. They use a
small fixed set of helpers (`assertTag`, `attrString`, `optional`, `flattenedChildWithTag`, `mapChildrenWithTag`,
`contentBytes`, ...), which makes them readable by a program.

## Goals

- `onNode` and `waitForNode` narrow the node from `tag`, `attrs` and `child`.
- `getChild` and `getChildren` accept only child tags that exist, and return the child's type.
- `query()` returns the typed reply when the request is known.
- Types can be regenerated with one command when WhatsApp changes.

## Non-goals

- Runtime validation. Existing guards such as `if (!jid)` stay.
- Changing values. Attributes remain strings on the wire; `t` is a string holding digits.
- Stanzas the project doesn't handle (payments, business, newsletters).

## Approaches

1. **Generate the stanzas in use (chosen).** Stays current, and the output stays small. Costs a generator.
2. **Generate every stanza.** The same generator, but a much larger file, mostly unused types.
3. **Write types by hand.** Quickest for a few stanzas, but goes stale when WhatsApp changes.

## Design

**Generator.** `scripts/gen-stanzas.ts`, run as `bun run stanzas:gen <path to wa-diff>`. It parses each listed root
module and everything it depends on, and writes one types-only file. The output is committed, so a wa-diff checkout
is needed only to regenerate. wa-diff code is parsed as text and never executed.

**Stanzas covered:** login success and failure, `pair-device`, `pair-success`, edge routing, stream errors, server
ping, pre-key upload, passive/active, unified session, messages and receipts (regular and peer). The list lives at
the top of the script; adding a stanza means adding its module name.

**Merging variants (builder's call).** These roots reach 475 modules, mostly optional message variants. Keeping
every combination as a union would explode, so each root becomes one shape: a field is required only if every
variant requires it, and literal values from different variants become a union. Separate roots with the same tag
stay separate members of a union.

**Types.** Every generated stanza must be assignable to `BinaryNode`, so `sendNode`, `sendAck` and the `node` event
keep working unchanged.

**Fallback.** A stanza with no schema stays a plain `BinaryNode`. The pre-key `count` query is one: wa-diff has no
schema for it. Helpers given a plain `BinaryNode` behave as they do today.

**Function matchers.** `isPrivateMessage`, `isGroupMessage`, `isPairDeviceIq` and `isPairSuccessIq` become type
guards, and `onNode` uses the guard's type.

**Errors.** The generator stops, naming the module, when it meets a helper or code shape it doesn't recognise. It
never guesses. A dependency missing from wa-diff also stops it, unless the script lists that module by name as
known missing. Today that is `WASmaxInMessageDeliverContentTypeTextOrReactionMixinGroup`.

## Testing

- Generator: small fixture modules, one per helper, compared with the expected types, plus one unknown-helper
  fixture that must fail.
- Types: a file of correct uses and `@ts-expect-error` misuses, checked by `tsc`.
- The project has no tests yet; use `bun test`.

A hand-written experiment with four stanzas already passes on TypeScript 7.1.2, including narrowing, rejected typos
and assignability to `BinaryNode`.

## Known baseline

`tsc -p tsconfig.json` already fails before this work: on the ignored `dist/` output, and on the unused
`handleNotification` in `src/Socket/messages/incoming.ts`. Judge the change by whether it adds errors in `src/`.
