import type { BinaryNode } from "@skidy89/signal-protocol";
import { describe, expect, spyOn, test } from "bun:test";
import type { GroupSettings } from "../../src/Socket/groups";
import { parseGroupInfo } from "../../src/Socket/notifications/group";
import { parseNotification } from "../../src/Socket/notifications/parse";
import { Socket } from "../../src/Socket/socket";
import { getChild, getContentString } from "../../src/utils";

const GROUP = "123-456@g.us";
const OWNER = "500@lid";
const OWNER_PN = "200@s.whatsapp.net";

const node = (
  tag: string,
  attrs: BinaryNode["attrs"] = {},
  content?: BinaryNode["content"],
): BinaryNode => ({ tag, attrs, content });

const groupNode = (extra: BinaryNode[] = []) =>
  node(
    "group",
    {
      id: "123-456",
      subject: "Paws",
      s_o: OWNER,
      s_o_pn: OWNER_PN,
      s_t: "20",
      creation: "10",
      creator: OWNER,
      creator_pn: OWNER_PN,
      creator_country_code: "MX",
      addressing_mode: "lid",
    },
    [
      node(
        "description",
        { id: "D1", participant: OWNER, participant_pn: OWNER_PN, t: "30" },
        [node("body", {}, Buffer.from("hi"))],
      ),
      node("participant", {
        jid: OWNER,
        phone_number: OWNER_PN,
        type: "superadmin",
        join_time: "11",
        participant_label: "boss",
      }),
      ...extra,
    ],
  );

const setup = () => {
  const sock = new Socket();
  sock.auth.creds.me = { id: "100:1@s.whatsapp.net", lid: "900:1@lid" };
  const sent: BinaryNode[] = [];
  spyOn(sock, "query").mockImplementation(async (iq) => {
    sent.push(iq);
    return node(
      "iq",
      { type: "result" },
      iq.attrs["type"] === "get" ? [groupNode()] : undefined,
    );
  });
  sock.groups.confirm();
  return { sock, sent };
};

const updatesOf = (...children: BinaryNode[]) => {
  const parsed = parseNotification(
    node(
      "notification",
      {
        type: "w:gp2",
        from: GROUP,
        participant: OWNER,
        participant_pn: OWNER_PN,
        t: "99",
      },
      children,
    ),
  );
  if (parsed.type !== "w:gp2") {
    throw new Error("Not a group notification");
  }
  return parsed.updates;
};

describe("reading", () => {
  test("who wrote the subject and the description, and when", () => {
    expect(parseGroupInfo(groupNode())).toMatchObject({
      id: GROUP,
      subject: "Paws",
      subjectOwner: OWNER,
      subjectOwnerPn: OWNER_PN,
      subjectTime: 20,
      ownerCountryCode: "MX",
      description: "hi",
      descriptionId: "D1",
      descriptionOwner: OWNER,
      descriptionOwnerPn: OWNER_PN,
      descriptionTime: 30,
      participants: [
        { jid: OWNER, role: "superadmin", label: "boss", joinTime: 11 },
      ],
    });
  });

  test("the settings", () => {
    const info = parseGroupInfo(
      groupNode([
        node("no_frequently_forwarded"),
        node("allow_admin_reports"),
        node("suspended"),
        node("parent", {
          default_membership_approval_mode: "request_required",
        }),
        node("member_link_mode", {}, Buffer.from("admin_link")),
        node("member_share_group_history_mode", {}, Buffer.from("admin_share")),
      ]),
    );
    expect(info).toMatchObject({
      noFrequentlyForwarded: true,
      adminReports: true,
      isSuspended: true,
      isCommunity: true,
      isCommunityClosed: true,
      memberLinkMode: "admin_link",
      memberShareHistoryMode: "admin_share",
      isHidden: false,
      announcement: false,
    });
  });

  test("joining needs approval only when its state is on", () => {
    const approval = (state: string) =>
      parseGroupInfo(
        groupNode([
          node("membership_approval_mode", {}, [node("group_join", { state })]),
        ]),
      ).joinApproval;
    expect(approval("on")).toBe(true);
    expect(approval("off")).toBe(false);
  });
});

describe("notifications", () => {
  test("update what is cached without asking again", async () => {
    const { sock, sent } = setup();
    await sock.groups.get(GROUP);
    await sock.groups.apply(
      GROUP,
      updatesOf(
        node("subject", { subject: "Claws", s_o: "7@lid", s_t: "40" }),
        node("description", { id: "D2" }, [node("delete")]),
        node("allow_admin_reports"),
        node("suspended"),
        node("demote", {}, [node("participant", { jid: OWNER })]),
      ),
    );
    const info = await sock.groups.get(GROUP);
    expect(sent).toHaveLength(1);
    expect(info).toMatchObject({
      subject: "Claws",
      subjectOwner: "7@lid",
      subjectTime: 40,
      descriptionId: "D2",
      descriptionOwner: OWNER,
      descriptionTime: 99,
      adminReports: true,
      isSuspended: true,
    });
    expect(info.description).toBeUndefined();
    expect(info.participants[0]).toMatchObject({ label: "boss", joinTime: 11 });
    expect(info.participants[0]?.role).toBeUndefined();
  });

  test("a property changed through mex makes it ask again", async () => {
    const { sock, sent } = setup();
    const acked = Promise.withResolvers<void>();
    spyOn(sock, "sendAck").mockImplementation(() => acked.resolve());
    await sock.groups.get(GROUP);
    const payload = {
      data: {
        xwa2_notify_group_on_prop_change: {
          id: GROUP,
          properties: { member_link_mode: "ADMIN_LINK" },
        },
      },
    };
    sock.nodes.dispatch(
      node("notification", { type: "mex", from: GROUP, id: "1" }, [
        node(
          "update",
          { op_name: "NotificationGroupMemberLinkPropertyUpdate" },
          Buffer.from(JSON.stringify(payload)),
        ),
      ]),
    );
    await acked.promise;
    expect(sock.groups.peek(GROUP)).toBeUndefined();
    await sock.groups.get(GROUP);
    expect(sent).toHaveLength(2);
  });
});

describe("changing", () => {
  test("the subject goes to the group, and is read again", async () => {
    const { sock, sent } = setup();
    await sock.groups.get(GROUP);
    await sock.groups.groupUpdateSubject(GROUP, "Claws 🐾");
    const iq = sent.at(-1);
    expect(iq?.attrs).toEqual({ to: GROUP, type: "set", xmlns: "w:g2" });
    expect(getContentString(getChild(iq, "subject"))).toBe("Claws 🐾");
    expect(sock.groups.peek(GROUP)).toBeUndefined();
  });

  test("the description names the one it replaces", async () => {
    const { sock, sent } = setup();
    await sock.groups.groupUpdateDescription(GROUP, "new");
    const description = getChild(sent.at(-1), "description");
    expect(description?.attrs["prev"]).toBe("D1");
    expect(description?.attrs["id"]).toMatch(/^[0-9A-F]{16}$/);
    expect(description?.attrs["delete"]).toBeUndefined();
    expect(getContentString(getChild(description, "body"))).toBe("new");
  });

  test("an empty description deletes it", async () => {
    const { sock, sent } = setup();
    await sock.groups.groupUpdateDescription(GROUP, "");
    const description = getChild(sent.at(-1), "description");
    expect(description?.attrs).toMatchObject({ prev: "D1", delete: "true" });
    expect(description?.content).toBeUndefined();
  });

  test.each<[GroupSettings, BinaryNode[]]>([
    [{ announcement: true }, [node("announcement")]],
    [{ locked: false }, [node("unlocked")]],
    [{ noFrequentlyForwarded: false }, [node("frequently_forwarded_ok")]],
    [{ adminReports: false }, [node("not_allow_admin_reports")]],
    [{ ephemeralDuration: 0 }, [node("not_ephemeral")]],
    [
      { ephemeralDuration: 86_400, joinApproval: true },
      [
        node("ephemeral", { expiration: "86400" }),
        node("membership_approval_mode", {}, [
          node("group_join", { state: "on" }),
        ]),
      ],
    ],
  ])("settings %j", async (settings, expected) => {
    const { sock, sent } = setup();
    await sock.groups.groupUpdateSettings(GROUP, settings);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.content).toEqual(expected);
  });

  test("no settings, no query", async () => {
    const { sock, sent } = setup();
    await sock.groups.groupUpdateSettings(GROUP, {});
    expect(sent).toHaveLength(0);
  });
});
