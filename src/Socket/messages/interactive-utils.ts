import { randomBytes } from "node:crypto";
import type { proto } from "../../defaults";
import type { BinaryNode } from "@skidy89/signal-protocol";
import type { InteractiveButtonName } from "./interactive-types";

export type * from "./interactive-types";

export const interactiveButtonNames = [
  "offer_payment_account",
  "review_and_pay",
  "payment_info",
  "br_payment_state",
  "review_order",
  "order_status",
  "payment_status",
  "payment_method",
  "open_webview",
  "message_with_link_status",
  "cta_url",
  "cta_call",
  "quick_reply",
  "catalog_message",
  "cta_catalog",
  "cta_copy",
  "galaxy_message",
  "payment_reminder",
  "booking_confirmation",
  "booking_status",
  "call_permission_request",
  "payment_request",
  "api_signup",
  "inapp_signup",
  "cta_app",
  "form_message",
] as const satisfies readonly InteractiveButtonName[];

const FLOWS_MAP: Record<string, string> = {
  mpm: "mpm",
  cta_catalog: "cta_catalog",
  send_location: "send_location",
  call_permission_request: "call_permission_request",
  wa_payment_transaction_details: "wa_payment_transaction_details",
  automated_greeting_message_view_catalog:
    "automated_greeting_message_view_catalog",
  offer_payment_account: "offer_payment_account",
  br_payment_state: "br_payment_state",
  order_status: "order_status",
  review_order: "order_status",
  payment_status: "payment_status",
  payment_method: "payment_method",
  open_webview: "message_with_link",
  message_with_link_status: "message_with_link_status",
  cta_url: "cta_url",
  cta_call: "cta_call",
  quick_reply: "quick_reply",
  catalog_message: "catalog_message",
  cta_copy: "cta_copy",
  galaxy_message: "galaxy_message",
  payment_reminder: "payment_reminder",
  booking_confirmation: "booking_confirmation",
  booking_status: "booking_confirmation",
  payment_request: "payment_request",
  api_signup: "api_signup",
  inapp_signup: "inapp_signup",
  cta_app: "cta_app",
  form_message: "form_message",
};
const DECISION_SOURCE_CONTENT = [
  {
    tag: "decision_source",
    attrs: { value: "df" },
  },
];
const LIST_TYPE_CONTENT = {
  tag: "list",
  attrs: { v: "2", type: "product_list" },
};
const NATIVE_FLOW_ATTRIBUTE = { type: "native_flow", v: "1" };
const MIXED_NATIVE_FLOW = {
  tag: "interactive",
  attrs: NATIVE_FLOW_ATTRIBUTE,
  content: [
    {
      tag: "native_flow",
      attrs: { v: "9", name: "mixed" },
    },
  ],
};
const SUPPORTED = new Set([
  "quick_reply",
  "cta_call",
  "cta_url",
  "cta_catalog",
  "catalog_message",
  "cta_copy",
  "galaxy_message",
  "review_order",
  "order_status",
  "payment_reminder",
  "booking_confirmation",
  "booking_status",
  "payment_request",
  "api_signup",
  "inapp_signup",
  "cta_app",
  "form_message",
]);

export function validateNativeFlowButtons(
  buttons: { name?: string }[],
): string | null {
  if (!buttons.length || !Array.isArray(buttons)) {
    return "no buttons";
  }
  const firstIsQuick = buttons[0]?.name === "quick_reply";
  const max = firstIsQuick ? 10 : 3;
  if (buttons.length > max) {
    return `you can only have ${max} buttons for ${firstIsQuick ? "quick_reply" : "CTAs"}`;
  }

  for (const b of buttons.slice(1)) {
    if (!b.name || !SUPPORTED.has(b.name)) {
      return `button not supported: ${b.name}`;
    }
    if ((b.name === "quick_reply") !== firstIsQuick) {
      return "don't mix quick_reply with CTAs";
    }
  }
  return null;
}
export const getBizBinaryNode = (message: proto.Message): BinaryNode => {
  const flowMsg = message.interactiveMessage?.nativeFlowMessage;
  const carrouselMsg = message.interactiveMessage?.carouselMessage;
  if (carrouselMsg) {
    return {
      attrs: {},
      tag: "biz",
      content: [MIXED_NATIVE_FLOW],
    };
  }
  const firstButtonName = flowMsg?.buttons?.[0]?.name;
  const qualityContent = {
    tag: "quality_control",
    attrs: {
      decision_id: randomBytes(20).toString("hex"),
      source_type: "third_party",
    },
    content: DECISION_SOURCE_CONTENT,
  };
  const bizAttributes: Record<string, string> = {
    actual_actors: "2",
    host_storage: "2",
    privacy_mode_ts: `${(Date.now() / 1000) | Math.trunc(0)}`,
  };
  if (
    firstButtonName === "review_and_pay" ||
    firstButtonName === "payment_info"
  ) {
    bizAttributes["native_flow_name"] =
      firstButtonName === "review_and_pay" ? "order_details" : firstButtonName;
    return {
      tag: "biz",
      attrs: bizAttributes,
      content: [qualityContent],
    };
  }
  const nativeFlowName = firstButtonName
    ? FLOWS_MAP[firstButtonName]
    : undefined;
  if (nativeFlowName) {
    return {
      tag: "biz",
      attrs: bizAttributes,
      content: [
        {
          tag: "interactive",
          attrs: NATIVE_FLOW_ATTRIBUTE,
          content: [
            {
              tag: "native_flow",
              attrs:
                nativeFlowName === "form_message"
                  ? { name: nativeFlowName }
                  : { v: "2", name: nativeFlowName },
            },
          ],
        },
        qualityContent,
      ],
    };
  }

  if (flowMsg || message.buttonsMessage || message.templateMessage) {
    return {
      tag: "biz",
      attrs: bizAttributes,
      content: [MIXED_NATIVE_FLOW, qualityContent],
    };
  }
  if (message.listMessage) {
    return {
      tag: "biz",
      attrs: bizAttributes,
      content: [LIST_TYPE_CONTENT, qualityContent],
    };
  }
  return {
    tag: "biz",
    attrs: bizAttributes,
    content: [qualityContent],
  };
};
