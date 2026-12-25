import type { BinaryNode } from "@skidy89/signal-protocol";

const MAX_ORPHANS = 500;

export class BotOrphans {
  private readonly byTarget = new Map<string, Map<string, BinaryNode>>();
  private size = 0;

  add(targetId: string, node: BinaryNode) {
    const nodes = this.byTarget.get(targetId) ?? new Map<string, BinaryNode>();
    const key = `${node.attrs["from"]}\0${node.attrs["id"]}`;
    if (!nodes.has(key)) {
      this.size++;
    }
    nodes.set(key, node);
    this.byTarget.set(targetId, nodes);
    while (this.size > MAX_ORPHANS) {
      const oldest = this.byTarget.keys().next();
      if (oldest.done) {
        break;
      }
      this.take(oldest.value);
    }
  }

  take(targetId: string): BinaryNode[] {
    const nodes = this.byTarget.get(targetId);
    if (!nodes) {
      return [];
    }
    this.byTarget.delete(targetId);
    this.size -= nodes.size;
    return [...nodes.values()];
  }
}
