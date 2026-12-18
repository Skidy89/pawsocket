import { expect, test } from "bun:test";
import { parseIncoming } from "../../scripts/stanzas/parse";
import { loadFixture } from "./load";

const parse = (root: string, extra?: Record<string, string>) =>
  parseIncoming(root, loadFixture(extra));
const required = (values: string[] | null = null) => ({ optional: false, values });
const optional = (values: string[] | null = null) => ({ optional: true, values });

test("edge routing: required children down to the bytes", () => {
  const shape = parse("WASmaxInEdgeEdgeRoutingRequest");
  expect(shape.tag).toBe("ib");
  expect(shape.attrs).toEqual({ from: required(["s.whatsapp.net"]) });
  const routing = shape.children["edge_routing"]!;
  expect(routing.optional).toBe(false);
  expect(routing.shape.children["routing_info"]).toEqual({
    optional: false,
    shape: { tag: "routing_info", attrs: {}, children: {}, content: true },
  });
});

test("pair-success: device, optional children, enums and a required mixin", () => {
  const shape = parse("WASmaxInMdSetRegRequest");
  expect(shape.attrs).toEqual({
    from: required(["s.whatsapp.net"]),
    xmlns: required(["md"]),
    id: required(),
    type: required(["set"]),
  });
  const kids = shape.children["pair-success"]!.shape.children;
  expect(kids["device"]).toEqual({
    optional: false,
    shape: {
      tag: "device",
      attrs: { jid: required(), lid: required(), beta: optional(["false", "true"]) },
      children: {},
      content: false,
    },
  });
  expect(kids["biz"]!.optional).toBe(true);
  expect(kids["biz"]!.shape.attrs).toEqual({ name: required() });
  for (const tag of ["jurisdiction", "device-identity", "platform"]) {
    expect(kids[tag]!.optional).toBe(false);
  }
  const metadata = kids["encryption-metadata"]!.shape;
  expect(metadata.attrs["algorithm"]).toEqual(required(["aes-256-gcm"]));
  expect(metadata.children["nonce"]!.shape.content).toBe(true);
});

test("stream conflict: optional attrs on the node and on its child", () => {
  const shape = parse("WASmaxInStreamErrorConflictRequest");
  expect(shape.attrs).toEqual({ code: optional() });
  expect(shape.children["conflict"]!.shape.attrs).toEqual({
    type: required(),
    reason: optional(),
  });
});

test("alternatives unite, and an optional mixin guarantees nothing", () => {
  const shape = parse("WASmaxInTestChoiceRequest");
  expect(shape.attrs).toEqual({
    kind: required(), // not narrowed to "special"
    mode: required(["a", "b"]),
    only_a: optional(),
    extra: optional(),
  });
  expect(shape.children["item"]!.optional).toBe(false);
  expect(shape.children["item"]!.shape.attrs).toEqual({ deep: optional() });
});

test("an unknown helper stops the parser, naming it and the module", () => {
  const source = `__d("WASmaxInNewRequest",["WASmaxParseUtils"],(function(t,n,r,o,a,i,l){function e(e){var t=o("WASmaxParseUtils").attrBrandNew(e,"x");return t.success?o("WAResultOrError").makeResult({x:t.value}):t}l.parseNewRequest=e}),98);`;
  const run = () => parse("WASmaxInNewRequest", { WASmaxInNewRequest: source });
  expect(run).toThrow(/WASmaxInNewRequest/);
  expect(run).toThrow(/attrBrandNew/);
});

test("an unknown statement stops the parser", () => {
  const source = `__d("WASmaxInNewRequest",[],(function(t,n,r,o,a,i,l){function e(e){for(;;){}}l.parseNewRequest=e}),98);`;
  expect(() => parse("WASmaxInNewRequest", { WASmaxInNewRequest: source })).toThrow(
    /WASmaxInNewRequest.*ForStatement/,
  );
});

test("a missing dependency is named", () => {
  const source = loadFixture()("WASmaxInMdSetRegRequest")!.replaceAll(
    "WASmaxInMdBaseIQSetRequestMixin",
    "WASmaxInMdGoneMixin",
  );
  expect(() =>
    parse("WASmaxInMdSetRegRequest", { WASmaxInMdSetRegRequest: source }),
  ).toThrow(/WASmaxInMdGoneMixin/);
});

test("formatting doesn't matter", () => {
  const name = "WASmaxInEdgeEdgeRoutingRequest";
  const oneLine = loadFixture()(name)!.replace(/\s+/g, " ");
  expect(parse(name, { [name]: oneLine })).toEqual(parse(name));
});

test("an enum that no longer exists upstream allows any string", () => {
  const source = loadFixture()("WASmaxInMdSetRegRequest")!.replace(
    "ENUM_FALSE_TRUE",
    "ENUM_RENAMED",
  );
  const shape = parse("WASmaxInMdSetRegRequest", { WASmaxInMdSetRegRequest: source });
  const { device } = shape.children["pair-success"]!.shape.children;
  expect(device!.shape.attrs["beta"]).toEqual(optional());
});

test("makeResult as a child's parser accepts any such child", () => {
  const shape = parse("WASmaxInMessageDeliverUnavailableMixin", {
    WASmaxInMessageDeliverEnums: `__d("WASmaxInMessageDeliverEnums",[],(function(t,n,r,o,a,i){var e={hosted:"hosted"};i.ENUM_HOSTED_VIEWONCE=e}),66);`,
  });
  expect(shape.children["enc"]).toEqual({
    optional: true,
    shape: { tag: "enc", attrs: {}, children: {}, content: false },
  });
});

test("literalContent takes its helper before the node", () => {
  const shape = parse("WASmaxInGroupsAdminAddModeMixin");
  expect(shape.content).toBe(true);
});
