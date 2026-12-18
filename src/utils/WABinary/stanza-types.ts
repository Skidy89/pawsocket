import type { BinaryNode } from "@skidy89/signal-protocol";
import type { IncomingStanza, StanzaQuery } from "./stanzas.generated";

/** the children a node can hold */
type Kids<N> = N extends { content?: infer C }
  ? Extract<C, readonly unknown[]> extends readonly (infer K)[]
    ? K
    : never
  : never;

/** whether nothing is known about the node, as with a plain `BinaryNode` */
type IsPlain<N> = string extends (N extends { tag: infer T } ? T : never)
  ? true
  : false;

/** the tags of a node's children; any string for a plain `BinaryNode` */
export type ChildTag<N> =
  IsPlain<N> extends true
    ? string
    : Kids<N> extends { tag: infer T extends string }
      ? T
      : never;

/** a node's child with tag `T` */
export type ChildOf<N, T> =
  IsPlain<N> extends true ? BinaryNode : Extract<Kids<N>, { tag: T }>;

/** the parts of a `NodeFilter` that choose a type */
type FilterTag<F> = F extends { tag: infer T }
  ? T extends readonly (infer U)[]
    ? U
    : T
  : string;

type WithTag<T> = string extends T
  ? BinaryNode
  : [Extract<IncomingStanza, { tag: T }>] extends [never]
    ? BinaryNode
    : Extract<IncomingStanza, { tag: T }>;

type WithAttrs<S, A> = S extends { attrs: infer SA }
  ? A extends { [K in keyof A]: K extends keyof SA ? SA[K] : never }
    ? S
    : never
  : never;

type WithChild<S, C> = S extends unknown
  ? C extends ChildTag<S>
    ? S
    : never
  : never;

type FilterAttrs<S, F> = F extends { attrs: infer A }
  ? IsPlain<S> extends true
    ? S
    : WithAttrs<S, A>
  : S;

type FilterChild<S, F> = F extends { child: infer C }
  ? IsPlain<S> extends true
    ? S
    : WithChild<S, C>
  : S;

type OrPlain<S> = [S] extends [never] ? BinaryNode : S;

/** the stanzas a `NodeFilter` lets through; a plain `BinaryNode` when none has a type */
export type Matched<F> = OrPlain<
  FilterChild<FilterAttrs<WithTag<FilterTag<F>>, F>, F>
>;

/** the reply of the query with this xmlns and child, if there is one */
type KnownReply<N> = N extends {
  attrs: { xmlns: infer X };
  content: readonly { tag: infer T }[];
}
  ? StanzaQuery extends infer Q
    ? Q extends {
        request: { attrs: { xmlns: X } } & infer R;
        reply: infer Reply;
      }
      ? T extends ChildTag<R>
        ? Reply
        : never
      : never
    : never
  : never;

/** the reply to a request; a plain `BinaryNode` when its type isn't known */
export type ReplyTo<N> = OrPlain<KnownReply<N>>;
