import type { BinaryNode } from "@skidy89/signal-protocol";
import {
  getChild,
  isUserJid,
  jidNormalizedUser,
  profilePicture,
  S_WHATSAPP_NET,
  type MediaStream,
} from "../../utils";
import { isMe } from "../lid";
import type { Socket } from "../socket";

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
}
