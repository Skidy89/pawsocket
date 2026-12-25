import type { BinaryNode } from "@skidy89/signal-protocol";
import {
  areJidsSameUser,
  getChild,
  getChildren,
  getContentString,
  GROUP_SERVER,
  jidEncode,
} from "../../utils";
import { pairFrom } from "../lid";
import { getChildString, optionalNumber } from "./fields";
import type { GroupInfo, GroupParticipant, GroupUpdate } from "./types";

const parseParticipant = ({ attrs }: BinaryNode): GroupParticipant[] => {
  const jid = attrs["jid"];
  if (!jid) {
    return [];
  }
  const pair =
    pairFrom(jid, attrs["phone_number"]) ?? pairFrom(jid, attrs["lid"]);
  return [
    {
      jid,
      lid: pair?.lid,
      pn: pair?.pn,
      username: attrs["participant_username"] ?? attrs["username"],
      displayName: attrs["display_name"],
      role: attrs["type"],
      label: attrs["participant_label"],
      joinTime: optionalNumber(attrs["join_time"]),
    },
  ];
};

const parseParticipants = (node: BinaryNode, tag = "participant") =>
  getChildren(node, tag).flatMap(parseParticipant);

const isApprovalOn = (mode: BinaryNode | undefined) =>
  getChild(mode, "group_join")?.attrs["state"] === "on";

/** reads a `<group>`, from a create notification or a metadata query */
export const parseGroupInfo = (group: BinaryNode): GroupInfo => {
  const { attrs } = group;
  const id = attrs["id"];
  if (!id) {
    throw new Error("Missing group id");
  }
  const description = getChild(group, "description");
  const parent = getChild(group, "parent");
  return {
    id: id.includes("@") ? id : jidEncode(id, GROUP_SERVER),
    subject: attrs["subject"],
    subjectOwner: attrs["s_o"],
    subjectOwnerPn: attrs["s_o_pn"],
    subjectTime: optionalNumber(attrs["s_t"]),
    creation: optionalNumber(attrs["creation"]),
    owner: attrs["creator"],
    ownerPn: attrs["creator_pn"],
    ownerUsername: attrs["creator_username"],
    ownerCountryCode: attrs["creator_country_code"],
    description: getChildString(description, "body"),
    descriptionId: description?.attrs["id"],
    descriptionOwner: description?.attrs["participant"],
    descriptionOwnerPn: description?.attrs["participant_pn"],
    descriptionTime: optionalNumber(description?.attrs["t"]),
    addressingMode: attrs["addressing_mode"],
    linkedParent: getChild(group, "linked_parent")?.attrs["jid"],
    ephemeralDuration: optionalNumber(
      getChild(group, "ephemeral")?.attrs["expiration"],
    ),
    memberAddMode: getChildString(group, "member_add_mode"),
    memberLinkMode: getChildString(group, "member_link_mode"),
    memberShareHistoryMode: getChildString(
      group,
      "member_share_group_history_mode",
    ),
    announcement: !!getChild(group, "announcement"),
    locked: !!getChild(group, "locked"),
    noFrequentlyForwarded: !!getChild(group, "no_frequently_forwarded"),
    adminReports: !!getChild(group, "allow_admin_reports"),
    nonAdminSubGroupCreation: !!getChild(
      group,
      "allow_non_admin_sub_group_creation",
    ),
    isCommunity: !!parent,
    isCommunityClosed:
      parent?.attrs["default_membership_approval_mode"] === "request_required",
    isDefaultSubGroup: !!getChild(group, "default_sub_group"),
    isGeneralChat: !!getChild(group, "general_chat"),
    isHidden: !!getChild(group, "hidden_group"),
    isSuspended: !!getChild(group, "suspended"),
    joinApproval: isApprovalOn(getChild(group, "membership_approval_mode")),
    participants: parseParticipants(group),
  };
};

export const parseGroupUpdate = (
  node: BinaryNode,
  child: BinaryNode,
): GroupUpdate => {
  const { participant: author, participant_pn: authorPn } = node.attrs;
  const isAuthor = (jid: string | undefined) =>
    areJidsSameUser(jid, author) || areJidsSameUser(jid, authorPn);

  switch (child.tag) {
    case "create": {
      const group = getChild(child, "group");
      if (!group) {
        throw new Error("Missing group in create notification");
      }
      return { action: "create", group: parseGroupInfo(group) };
    }
    case "add":
    case "remove":
    case "promote":
    case "demote":
    case "modify": {
      const participants = parseParticipants(child);
      const left =
        child.tag === "remove" &&
        participants.length === 1 &&
        isAuthor(participants[0]?.jid);
      return { action: left ? "leave" : child.tag, participants };
    }
    case "groups_dirty":
      return {
        action: "dirty",
        groups: getChildren(child, "group").flatMap(
          ({ attrs }) => attrs["jid"] ?? [],
        ),
      };
    case "subject":
      return {
        action: "subject",
        subject: child.attrs["subject"],
        owner: child.attrs["s_o"],
        ownerPn: child.attrs["s_o_pn"],
        time: optionalNumber(child.attrs["s_t"]),
      };
    case "description":
      return {
        action: "description",
        description: getChildString(child, "body"),
        id: child.attrs["id"],
        owner: author,
        ownerPn: authorPn,
        time: optionalNumber(node.attrs["t"]),
      };
    case "ephemeral":
    case "not_ephemeral":
      return {
        action: "ephemeral",
        duration: Number(child.attrs["expiration"] ?? 0),
      };
    case "announcement":
    case "not_announcement":
      return {
        action: "announcement",
        enabled: child.tag === "announcement",
      };
    case "locked":
    case "unlocked":
      return { action: "locked", enabled: child.tag === "locked" };
    case "no_frequently_forwarded":
    case "frequently_forwarded_ok":
      return {
        action: "no_frequently_forwarded",
        enabled: child.tag === "no_frequently_forwarded",
      };
    case "allow_admin_reports":
    case "not_allow_admin_reports":
      return {
        action: "allow_admin_reports",
        enabled: child.tag === "allow_admin_reports",
      };
    case "allow_non_admin_sub_group_creation":
    case "not_allow_non_admin_sub_group_creation":
      return {
        action: "allow_non_admin_sub_group_creation",
        enabled: child.tag === "allow_non_admin_sub_group_creation",
      };
    case "suspended":
    case "unsuspended":
      return { action: "suspended", enabled: child.tag === "suspended" };
    case "invite":
      return { action: "invite", code: child.attrs["code"] };
    case "member_add_mode":
      return { action: "member_add_mode", mode: getContentString(child) };
    case "membership_approval_mode":
      return {
        action: "membership_approval_mode",
        state: getChild(child, "group_join")?.attrs["state"],
      };
    case "created_membership_requests":
    case "revoked_membership_requests": {
      const listed = [
        ...parseParticipants(child),
        ...parseParticipants(child, "requested_user"),
      ];
      const pair = pairFrom(author, authorPn);
      const participants =
        listed.length || !author
          ? listed
          : [{ jid: author, lid: pair?.lid, pn: pair?.pn }];
      const status =
        child.tag === "created_membership_requests"
          ? "created"
          : isAuthor(participants[0]?.jid)
            ? "revoked"
            : "rejected";
      return {
        action: "membership_request",
        status,
        method: child.attrs["request_method"],
        participants,
      };
    }
    default:
      return { action: "unknown", tag: child.tag };
  }
};
