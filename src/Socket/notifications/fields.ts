import type { BinaryNode } from "@skidy89/signal-protocol";
import { getChild, getContentString } from "../../utils";

export const getChildString = (node: BinaryNode | undefined, tag: string) =>
  getContentString(getChild(node, tag));

export const optionalNumber = (value: string | undefined) =>
  value === undefined ? undefined : Number(value);
