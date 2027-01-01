import type { BinaryNode } from "@skidy89/signal-protocol";
import {
  getChild,
  getChildren,
  isUserJid,
  jidNormalizedUser,
  profilePicture,
  S_WHATSAPP_NET,
  type MediaStream,
} from "../../utils";
import { isMe } from "../lid";
import type { Socket } from "../socket";

const removeDevice = (jid: string, reason = "user_initiated"): BinaryNode => ({
  tag: "iq",
  attrs: { to: "s.whatsapp.net", xmlns: "md", type: "set" },
  content: [{ tag: "remove-companion-device", attrs: { jid, reason } }],
});

export class MeSocket {
  constructor(private socket: Socket) {}
  async removeProfilePicture(jid: string) {
    if (!this.socket.auth.creds.me) {
      throw new Error("not logged in");
    }
    const query: BinaryNode = {
      tag: "iq",
      attrs: {
        to: S_WHATSAPP_NET,
        type: "set",
        xmlns: "w:profile:picture",
      },
    };
    if (!isMe(jid, this.socket.auth.creds.me)) {
      query.attrs["target"] = jid;
    }
    await this.socket.query(query);
  }
  async getProfilePicture(
    jid: string,
    type: "preview" | "image" = "image",
    timeoutMs?: number,
  ): Promise<string | undefined> {
    const { me } = this.socket.auth.creds;
    if (!me) {
      throw new Error("not logged in");
    }
    const { tcTokens } = this.socket;
    let target = jidNormalizedUser(jid);
    let token: BinaryNode[] | undefined;
    if (isMe(target, me)) {
      target = jidNormalizedUser(me.lid ?? me.id);
    } else if (isUserJid(target)) {
      target = await tcTokens.resolveTokenJid(target);
      token = await tcTokens.storeFromJid(target);
    }
    const result = await this.socket.query(
      {
        tag: "iq",
        attrs: {
          target,
          to: S_WHATSAPP_NET,
          type: "get",
          xmlns: "w:profile:picture",
        },
        content: [
          { tag: "picture", attrs: { type, query: "url" }, content: token },
        ],
      },
      timeoutMs,
    );
    return getChild(result, "picture")?.attrs["url"];
  }
  async setProfile(jid: string, content: MediaStream) {
    if (!this.socket.auth.creds.me) {
      throw new Error("not logged in");
    }
    const img = await profilePicture(content);
    const query: BinaryNode = {
      tag: "iq",
      attrs: {
        to: S_WHATSAPP_NET,
        type: "set",
        xmlns: "w:profile:picture",
      },
      content: [
        {
          tag: "picture",
          attrs: { type: "image" },
          content: img,
        },
      ],
    };
    if (!isMe(jid, this.socket.auth.creds.me)) {
      query.attrs["target"] = jid;
    }
    await this.socket.query(query);
  }
  async logout() {
    if (!this.socket.auth.creds.me) {
      throw new Error("not logged in");
    }
    const { me } = this.socket.auth.creds;
    const jid = jidNormalizedUser(me.id);
    await this.socket.query(removeDevice(jid));
  }
  /**
   * use seconds for ephemeral_duration
   */
  async setMood({
    text,
    emoji,
    ephemeral_duration,
  }: {
    text: string;
    emoji?: string;
    ephemeral_duration: number;
  }) {
    this.socket.isLogged();
    await this.socket.mexQuery({
      c: {
        variables: {
          input: { text, emoji: { content: emoji } },
          ephemeral_duration_sec: ephemeral_duration,
        },
      },
    });
  }
  async changeName(name: string) {
    this.socket.isLogged();
    await this.socket.query({
      attrs: {
        name,
      },
      tag: "presence",
    });
  }
  async changeLastSeen(lastSeen: "all" | "contacts" | "none") {
    this.socket.isLogged();
    await this.socket.privacyQuery({ name: "last", value: lastSeen });
  }
  async changeProfilePictureVisibility(
    visibility: "all" | "contacts" | "none",
  ) {
    this.socket.isLogged();
    await this.socket.privacyQuery({
      name: "profile",
      value: visibility,
    });
  }
  async changeAboutVisibility(visibility: "all" | "contacts" | "none") {
    this.socket.isLogged();
    await this.socket.privacyQuery({
      name: "about",
      value: visibility,
    });
  }
  async changeStatusVisibility(visibility: "all" | "contacts" | "none") {
    this.socket.isLogged();
    await this.socket.privacyQuery({
      name: "status",
      value: visibility,
    });
  }
  async changeReadReceiptsVisibility(visibility: "all" | "contacts" | "none") {
    this.socket.isLogged();
    await this.socket.privacyQuery({
      name: "read_receipts",
      value: visibility,
    });
  }
  async blocklist(): Promise<{ jid: string; pn: string | undefined }[]> {
    const reply = await this.socket.query({
      tag: "iq",
      attrs: { to: S_WHATSAPP_NET, type: "get", xmlns: "blocklist" },
    });
    const list = getChild(reply, "list") ?? reply;
    return getChildren(list, "item").flatMap(({ attrs }) =>
      attrs["jid"] ? [{ jid: attrs["jid"], pn: attrs["pn_jid"] }] : [],
    );
  }
}
