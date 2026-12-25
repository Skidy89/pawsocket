import { getChild, getChildren, S_WHATSAPP_NET, toError } from "../utils";
import type { Socket } from "./socket";

export class ServerProps {
  private values = new Map<string, string>();

  constructor(private readonly sock: Socket) {}

  async fetch(): Promise<void> {
    try {
      const result = await this.sock.query({
        tag: "iq",
        attrs: { to: S_WHATSAPP_NET, type: "get", xmlns: "abt" },
        content: [{ tag: "props", attrs: { protocol: "1" } }],
      });
      const props = getChild(result, "props");
      if (!props) {
        throw new Error("No props in the answer");
      }
      const values = new Map<string, string>();
      for (const { attrs } of getChildren(props, "prop")) {
        const { config_code: code, config_value: value } = attrs;
        if (code && value !== undefined) {
          values.set(code, value);
        }
      }
      this.values = values;
      this.sock.logger?.debugLog(`[PROPS] fetched ${values.size} props`);
    } catch (error) {
      this.sock.logger?.warn("[PROPS] not fetched", toError(error).message);
    }
  }

  get(code: string): string | undefined {
    return this.values.get(code);
  }

  isEnabled(code: string, fallback = false): boolean {
    const value = this.values.get(code);
    return value === undefined
      ? fallback
      : value === "1" || value === "true" || value === "True";
  }
}
