import { expect, test } from "bun:test";
import { parseOutgoing } from "../../scripts/stanzas/parse";
import { loadFixture } from "./load";

const parse = (root: string, extra?: Record<string, string>) =>
  parseOutgoing(root, loadFixture(extra));
const required = (values: string[] | null = null) => ({ optional: false, values });
const optional = (values: string[] | null = null) => ({ optional: true, values });
const leaf = (tag: string, content: boolean) => ({
  optional: false,
  shape: { tag, attrs: {}, children: {}, content },
});

test("passive iq: literal attrs, an optional id and an empty child", () => {
  expect(parse("WASmaxOutPassiveModeActiveIQRequest")).toEqual({
    tag: "iq",
    attrs: {
      id: optional(), // query() fills it in
      type: required(["set"]),
      xmlns: required(["passive"]),
      to: required(["s.whatsapp.net"]),
    },
    children: { active: leaf("active", false) },
    content: false,
  });
});

test("unified session: an id that isn't the request's stays required", () => {
  const shape = parse("WASmaxOutUnifiedSessionShareRequest");
  expect(shape.tag).toBe("ib");
  expect(shape.children["unified_session"]!.shape.attrs).toEqual({ id: required() });
});

test("mixins merge into the node they are given", () => {
  const shape = parse("WASmaxOutTestSetRequest");
  expect(shape.tag).toBe("iq");
  expect(shape.attrs).toEqual({
    id: optional(),
    type: required(["set"]),
    xmlns: required(["encrypt"]),
    to: required(["s.whatsapp.net"]),
  });
  expect(shape.children["skey"]).toEqual({
    optional: false,
    shape: {
      tag: "skey",
      attrs: {},
      children: {
        id: leaf("id", true),
        value: leaf("value", true),
        signature: leaf("signature", true),
      },
      content: false,
    },
  });
});

test("an optional merge and the branches of a group are optional", () => {
  const { children } = parse("WASmaxOutTestSetRequest");
  expect(children["op"]!.optional).toBe(true);
  expect(children["op"]!.shape.attrs["mode"]).toEqual(optional(["set"]));
  expect(children["op"]!.shape.attrs["reason"]).toEqual(optional());
  expect(children["op"]!.shape.children["coex_token"]!.optional).toBe(true);
  expect(children["list"]!.optional).toBe(true);
  expect(children["list"]!.shape.children["key"]!.optional).toBe(true);
  expect(children["list"]!.shape.children["key"]!.shape.children["id"]).toEqual(
    leaf("id", true),
  );
  expect(children["registration"]!.optional).toBe(true);
  expect(children["registration"]!.shape.content).toBe(true);
});

test("an unknown builder stops the parser, naming it and the module", () => {
  const source = loadFixture()("WASmaxOutPassiveModeActiveIQRequest")!.replace(
    '.smax("active"',
    '.brandNew("active"',
  );
  const run = () =>
    parse("WASmaxOutPassiveModeActiveIQRequest", {
      WASmaxOutPassiveModeActiveIQRequest: source,
    });
  expect(run).toThrow(/WASmaxOutPassiveModeActiveIQRequest.*WASmaxJsx\.brandNew/);
});
