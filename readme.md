## Typed stanzas

`onNode`, `waitForNode`, `query`, `getChild` and `getChildren` know the attributes and children of the stanzas in `src/utils/WABinary/stanzas.generated.ts`:

```ts
sock.onNode({ tag: "iq", child: "pair-success" }, (node) => {
  const device = getChild(getChild(node, "pair-success"), "device");
  device?.attrs.jid; // string | undefined
});
```

A stanza without a type is a plain `BinaryNode`. The types come from WhatsApp Web's own parsers and don't check what the server sends, so keep guarding against missing values. A filter only narrows to stanzas that have a type: `{ tag: "ib" }` is typed as edge routing, although the server sends other `<ib>` nodes too.

To update the types, clone [wa-diff](https://github.com/vinikjkkj/wa-diff) and run:

```sh
bun run stanzas:gen <path to wa-diff>
```

To type another stanza, add the module that parses or builds it to the lists in `scripts/gen-stanzas.ts`.
