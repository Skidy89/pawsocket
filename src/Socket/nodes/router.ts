import type { BinaryNode } from "@skidy89/signal-protocol";
import { getChild } from "../../utils/WABinary";
import { toError } from "../../utils/utils";

/**
 * Describes the nodes a handler wants. Every field given must match:
 * - `tag`: the node's tag, or one of several
 * - `attrs`: each listed attribute must equal the value given
 * - `child`: the node must have a direct child with this tag
 */
export interface NodeFilter {
  tag?: string | readonly string[];
  attrs?: Readonly<Record<string, string>>;
  child?: string;
}

/** a filter object, or a predicate for anything a filter can't express */
export type NodeMatcher = NodeFilter | ((node: BinaryNode) => boolean);

export type NodeHandler = (node: BinaryNode) => void | Promise<void>;

export type NodeGuard = (node: BinaryNode) => boolean;

export interface NodeRouteOptions {
  /** remove the handler after its first match */
  once?: boolean;
}

interface Route {
  /** undefined when any tag will do */
  tags: ReadonlySet<string> | undefined;
  /** undefined when the tag is all that counts */
  matches: ((node: BinaryNode) => boolean) | undefined;
  handler: NodeHandler;
  once: boolean;
}

export const matchesNode = (node: BinaryNode, filter: NodeFilter): boolean => {
  if (filter.tag !== undefined) {
    const tags = typeof filter.tag === "string" ? [filter.tag] : filter.tag;
    if (!tags.includes(node.tag)) {
      return false;
    }
  }
  if (filter.attrs) {
    for (const [key, value] of Object.entries(filter.attrs)) {
      if (node.attrs[key] !== value) {
        return false;
      }
    }
  }
  if (filter.child !== undefined && !getChild(node, filter.child)) {
    return false;
  }
  return true;
};

/** by tag first: it rules out most handlers without calling anything */
const tagsOf = (matcher: NodeMatcher) => {
  if (typeof matcher === "function" || matcher.tag === undefined) {
    return undefined;
  }
  return new Set(typeof matcher.tag === "string" ? [matcher.tag] : matcher.tag);
};

const toPredicate = (matcher: NodeMatcher) => {
  if (typeof matcher === "function") {
    return matcher;
  }
  const { attrs, child } = matcher;
  // the tag was checked already
  if (!attrs && child === undefined) {
    return undefined;
  }
  return (node: BinaryNode) => matchesNode(node, { attrs, child });
};

/**
 * Sends each incoming node to every handler whose matcher accepts it, in the
 * order they were added. A handler that throws or rejects doesn't stop the
 * others: its error goes to `onError`.
 */
export class NodeRouter {
  private routes: readonly Route[] = [];

  constructor(private readonly onError: (error: Error) => void) {}

  /** adds a handler; returns a function that removes it */
  on(
    matcher: NodeMatcher,
    handler: NodeHandler,
    options: NodeRouteOptions = {},
  ): () => void {
    const route: Route = {
      tags: tagsOf(matcher),
      matches: toPredicate(matcher),
      handler,
      once: options.once ?? false,
    };
    this.routes = [...this.routes, route];
    return () => this.remove(route);
  }

  once(matcher: NodeMatcher, handler: NodeHandler): () => void {
    return this.on(matcher, handler, { once: true });
  }

  /** resolves with the first node that matches, or rejects after `timeoutMs` */
  async waitFor(matcher: NodeMatcher, timeoutMs?: number): Promise<BinaryNode> {
    return new Promise((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const off = this.once(matcher, (node) => {
        clearTimeout(timer);
        resolve(node);
      });
      if (timeoutMs !== undefined) {
        timer = setTimeout(() => {
          off();
          reject(new Error(`Timed out after ${timeoutMs}ms waiting for node`));
        }, timeoutMs);
      }
    });
  }

  /** runs every matching handler; returns how many matched */
  dispatch(node: BinaryNode): number {
    let matched = 0;
    for (const route of this.routes) {
      if (route.tags && !route.tags.has(node.tag)) {
        continue;
      }
      let isMatch: boolean;
      try {
        isMatch = route.matches?.(node) ?? true;
      } catch (error) {
        this.onError(toError(error));
        continue;
      }
      if (!isMatch) {
        continue;
      }

      matched++;
      if (route.once) {
        this.remove(route);
      }
      try {
        const result = route.handler(node);
        if (result instanceof Promise) {
          result.catch((error: unknown) => this.onError(toError(error)));
        }
      } catch (error) {
        this.onError(toError(error));
      }
    }
    return matched;
  }

  clear() {
    this.routes = [];
  }

  private remove(route: Route) {
    this.routes = this.routes.filter((other) => other !== route);
  }
}
