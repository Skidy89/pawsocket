import { expect, test } from "bun:test";
import type { BinaryNode } from "@skidy89/signal-protocol";
import { NodeRouter } from "../../src/Socket/nodes";
import { getChild, getChildren } from "../../src/utils/WABinary";

const node = (
  tag: string,
  attrs: BinaryNode["attrs"] = {},
  content?: BinaryNode["content"],
): BinaryNode => ({ tag, attrs, content });
const setup = () => {
  const errors: Error[] = [];
  return { router: new NodeRouter((error) => errors.push(error)), errors };
};

test("filters by tag, list of tags, attrs and child", () => {
  const { router } = setup();
  const hits: string[] = [];
  router.on({ tag: "ib" }, () => void hits.push("tag"));
  router.on({ tag: ["ib", "message"] }, () => void hits.push("tags"));
  router.on({ tag: "ib", attrs: { from: "a" } }, () => void hits.push("attrs"));
  router.on({ tag: "ib", child: "edge_routing" }, () => void hits.push("child"));
  router.on((n) => n.tag === "ib", () => void hits.push("predicate"));

  expect(router.dispatch(node("ib", { from: "a" }, [node("edge_routing")]))).toBe(5);
  expect(hits).toEqual(["tag", "tags", "attrs", "child", "predicate"]);
  expect(router.dispatch(node("ib", { from: "b" }))).toBe(3);
  expect(router.dispatch(node("other"))).toBe(0);
});

test("once runs once", () => {
  const { router } = setup();
  let runs = 0;
  router.once({ tag: "ib" }, () => void runs++);
  router.dispatch(node("ib"));
  router.dispatch(node("ib"));
  expect(runs).toBe(1);
});

test("waitFor resolves with the match, or rejects after its timeout", async () => {
  const { router } = setup();
  const ib = node("ib");
  const waiting = router.waitFor({ tag: "ib" }, 1000);
  router.dispatch(ib);
  expect((await waiting) as BinaryNode).toBe(ib);
  await expect(router.waitFor({ tag: "ib" }, 5)).rejects.toThrow("Timed out after 5ms");
});

test("a handler that throws doesn't stop the next", () => {
  const { router, errors } = setup();
  let ran = false;
  router.on({ tag: "ib" }, () => {
    throw new Error("boom");
  });
  router.on({ tag: "ib" }, () => void (ran = true));
  router.dispatch(node("ib"));
  expect(ran).toBe(true);
  expect(errors.map((error) => error.message)).toEqual(["boom"]);
});

test("getChildren and getChild", () => {
  const a = node("a");
  const b = node("b");
  const parent = node("parent", {}, [a, b, a]);
  expect(getChildren(parent)).toEqual([a, b, a]);
  expect(getChildren(parent, "a")).toEqual([a, a]);
  expect(getChild(parent, "b")).toBe(b);
  expect(getChild(parent, "c")).toBeUndefined();
  expect(getChildren(undefined)).toEqual([]);
  expect(getChildren(node("text", {}, "bytes"))).toEqual([]);
});
