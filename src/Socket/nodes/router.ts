import type { BinaryNode } from "@skidy89/signal-protocol";
import { getChild, type Matched } from "../../utils/WABinary";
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

export type NodeHandler<N = BinaryNode> = (node: N) => void | Promise<void>;

/** a predicate that also tells TypeScript what the node is */
export type NodeGuard<N extends BinaryNode> = (node: BinaryNode) => node is N;

export interface NodeRouteOptions {
  /** remove the handler after its first match */
  once?: boolean;
}

interface Route {
  matches: (node: BinaryNode) => boolean;
  handler: NodeHandler;
  once: boolean;
}

export const matchesNode = (node: BinaryNode, filter: NodeFilter): boolean => {
  if (filter.tag !== undefined) {
    const tags = typeof filter.tag === "string" ? [filter.tag] : filter.tag;
    if (!tags.includes(node.tag)) return false;
  }
  if (filter.attrs) {
    for (const [key, value] of Object.entries(filter.attrs)) {
      if (node.attrs[key] !== value) return false;
    }
  }
  if (filter.child !== undefined && !getChild(node, filter.child)) {
    return false;
  }
  return true;
};

const toPredicate = (matcher: NodeMatcher) =>
  typeof matcher === "function"
    ? matcher
    : (node: BinaryNode) => matchesNode(node, matcher);

/**
 * Sends each incoming node to every handler whose matcher accepts it, in the
 * order they were added. A handler that throws or rejects doesn't stop the
 * others: its error goes to `onError`.
 */
export class NodeRouter {
  private routes: Route[] = [];

  constructor(private readonly onError: (error: Error) => void) {}

  /** adds a handler; returns a function that removes it */
  on<N extends BinaryNode>(
    matcher: NodeGuard<N>,
    handler: NodeHandler<N>,
    options?: NodeRouteOptions,
  ): () => void;
  on<const F extends NodeFilter>(
    matcher: F,
    handler: NodeHandler<Matched<F>>,
    options?: NodeRouteOptions,
  ): () => void;
  on(
    matcher: NodeMatcher,
    handler: NodeHandler,
    options?: NodeRouteOptions,
  ): () => void;
  on(
    matcher: NodeMatcher,
    handler: NodeHandler,
    options: NodeRouteOptions = {},
  ): () => void {
    const route: Route = {
      matches: toPredicate(matcher),
      handler,
      once: options.once ?? false,
    };
    this.routes.push(route);
    return () => this.remove(route);
  }

  once<N extends BinaryNode>(
    matcher: NodeGuard<N>,
    handler: NodeHandler<N>,
  ): () => void;
  once<const F extends NodeFilter>(
    matcher: F,
    handler: NodeHandler<Matched<F>>,
  ): () => void;
  once(matcher: NodeMatcher, handler: NodeHandler): () => void;
  once(matcher: NodeMatcher, handler: NodeHandler): () => void {
    return this.on(matcher, handler, { once: true });
  }

  /** resolves with the first node that matches, or rejects after `timeoutMs` */
  waitFor<N extends BinaryNode>(
    matcher: NodeGuard<N>,
    timeoutMs?: number,
  ): Promise<N>;
  waitFor<const F extends NodeFilter>(
    matcher: F,
    timeoutMs?: number,
  ): Promise<Matched<F>>;
  waitFor(matcher: NodeMatcher, timeoutMs?: number): Promise<BinaryNode>;
  waitFor(matcher: NodeMatcher, timeoutMs?: number): Promise<BinaryNode> {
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
    // copy: handlers may add or remove routes while running
    for (const route of [...this.routes]) {
      let isMatch: boolean;
      try {
        isMatch = route.matches(node);
      } catch (error) {
        this.onError(toError(error));
        continue;
      }
      if (!isMatch) continue;

      matched++;
      if (route.once) this.remove(route);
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
    const index = this.routes.indexOf(route);
    if (index !== -1) this.routes.splice(index, 1);
  }
}
