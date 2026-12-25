import type { BinaryNode } from "@skidy89/signal-protocol";
import { jidNormalizedUser, S_WHATSAPP_NET } from "../../utils";
import {
  botProfileProtocol,
  businessProtocol,
  contactProtocol,
  deviceProtocol,
  disappearingModeProtocol,
  featuresProtocol,
  lidProtocol,
  pictureProtocol,
  statusProtocol,
  textStatusProtocol,
  usernameProtocol,
  type FeatureName,
  type USyncProtocol,
} from "./protocols";
import type { USyncContext, USyncMode, USyncUser } from "./types";

const normalize = (jid: string | undefined) =>
  jid === undefined ? undefined : jidNormalizedUser(jid);

export class USyncQuery {
  mode: USyncMode = "query";
  context: USyncContext = "interactive";
  readonly protocols: USyncProtocol[] = [];
  readonly users: USyncUser[] = [];

  withMode(mode: USyncMode) {
    this.mode = mode;
    return this;
  }

  withContext(context: USyncContext) {
    this.context = context;
    return this;
  }

  withUser(user: USyncUser) {
    const { id, phone, username, pnJid } = user;
    if (!id && !phone && !username && !pnJid) {
      throw new Error("USync user needs an id, phone, username or pnJid");
    }
    this.users.push({
      id: normalize(id),
      lid: normalize(user.lid),
      pnJid: normalize(pnJid),
      phone,
      username,
      usernameKey: user.usernameKey,
      contactType: user.contactType,
      personaId: user.personaId,
      deviceHash: user.deviceHash,
      ts: user.ts,
      expectedTs: user.expectedTs,
      tcToken: user.tcToken,
      commonGid: user.commonGid,
    });
    return this;
  }

  withUsers(ids: Iterable<string>) {
    for (const id of ids) {
      this.withUser({ id });
    }
    return this;
  }

  withContactProtocol(addressingMode?: "pn" | "lid") {
    return this.withProtocol(contactProtocol(addressingMode));
  }

  withDeviceProtocol() {
    return this.withProtocol(deviceProtocol());
  }

  withBusinessProtocol(profileVersion?: number) {
    return this.withProtocol(businessProtocol(profileVersion));
  }

  withLidProtocol() {
    return this.withProtocol(lidProtocol());
  }

  withUsernameProtocol() {
    return this.withProtocol(usernameProtocol());
  }

  withPictureProtocol() {
    return this.withProtocol(pictureProtocol());
  }

  withStatusProtocol() {
    return this.withProtocol(statusProtocol());
  }

  withTextStatusProtocol() {
    return this.withProtocol(textStatusProtocol());
  }

  withDisappearingModeProtocol() {
    return this.withProtocol(disappearingModeProtocol());
  }

  withBotProfileProtocol() {
    return this.withProtocol(botProfileProtocol());
  }

  withFeaturesProtocol(features: readonly FeatureName[]) {
    return this.withProtocol(featuresProtocol(features));
  }

  build(sid: string): BinaryNode {
    if (!this.protocols.length) {
      throw new Error("USync query needs at least one protocol");
    }
    const { mode, context, protocols, users } = this;
    return {
      tag: "iq",
      attrs: { to: S_WHATSAPP_NET, type: "get", xmlns: "usync" },
      content: [
        {
          tag: "usync",
          attrs: { sid, index: "0", last: "true", mode, context },
          content: [
            {
              tag: "query",
              attrs: {},
              content: protocols.map(({ query }) => query),
            },
            {
              tag: "list",
              attrs: {},
              content: users
                .filter(({ id }) => id !== S_WHATSAPP_NET)
                .map((user) => this.buildUser(user)),
            },
          ],
        },
      ],
    };
  }

  private withProtocol(protocol: USyncProtocol) {
    if (!this.protocols.some(({ name }) => name === protocol.name)) {
      this.protocols.push(protocol);
    }
    return this;
  }

  private buildUser(user: USyncUser): BinaryNode {
    const { id, pnJid } = user;
    const attrs: Record<string, string> = {};
    if (id) {
      attrs["jid"] = id;
    }
    if (pnJid) {
      attrs["pn_jid"] = pnJid;
    }
    if (user.commonGid) {
      attrs["common_gid"] = user.commonGid;
    }

    const content: BinaryNode[] = [];
    if (user.tcToken) {
      content.push({ tag: "tctoken", attrs: {}, content: user.tcToken });
    }
    for (const protocol of this.protocols) {
      const node = protocol.forUser(user);
      if (node) {
        content.push(node);
      }
    }
    return { tag: "user", attrs, content };
  }
}
