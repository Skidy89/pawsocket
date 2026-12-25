export interface Attr {
  optional: boolean;
  /** the only values it can have; null for any string */
  values: string[] | null;
}

export interface Child {
  optional: boolean;
  shape: Shape;
}

/** what a WhatsApp Web parser or builder says about one node */
export interface Shape {
  /** empty while unknown */
  tag: string;
  attrs: Record<string, Attr>;
  children: Record<string, Child>;
  /** it holds bytes or text */
  content: boolean;
}

/** the tag WhatsApp's mixins use for "whatever node this is merged into" */
const ANY_TAG = "smax$any";

export const newShape = (tag = ""): Shape => ({
  tag,
  attrs: {},
  children: {},
  content: false,
});

const mergeTags = (a: string, b: string) => {
  if (!a || a === ANY_TAG) {
    return b || a;
  }
  if (!b || b === ANY_TAG || a === b) {
    return a;
  }
  throw new Error(`cannot merge <${a}> with <${b}>`);
};

const unite = (a: Attr["values"], b: Attr["values"]) =>
  a && b ? [...new Set([...a, ...b])] : null;

const intersect = (a: Attr["values"], b: Attr["values"]) => {
  if (!a || !b) {
    return a ?? b;
  }
  const both = a.filter((value) => b.includes(value));
  return both.length ? both : unite(a, b);
};

const mergeAttrs = (a: Attr, b: Attr): Attr => {
  // an optional check may not have held, so it can't narrow a required one
  if (a.optional !== b.optional) {
    return a.optional ? b : a;
  }
  return {
    optional: a.optional,
    values: (a.optional ? unite : intersect)(a.values, b.values),
  };
};

const mergeRecords = <T>(
  a: Record<string, T>,
  b: Record<string, T>,
  both: (a: T, b: T) => T,
  one: (only: T) => T,
) => {
  const merged: Record<string, T> = {};
  for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const left = a[key];
    const right = b[key];
    merged[key] = left && right ? both(left, right) : one((left ?? right)!);
  }
  return merged;
};

/** both shapes describe the node */
export const mergeAll = (a: Shape, b: Shape): Shape => ({
  tag: mergeTags(a.tag, b.tag),
  attrs: mergeRecords(a.attrs, b.attrs, mergeAttrs, (attr) => attr),
  children: mergeRecords(
    a.children,
    b.children,
    (left, right) => ({
      optional: left.optional && right.optional,
      shape: mergeAll(left.shape, right.shape),
    }),
    (child) => child,
  ),
  content: a.content || b.content,
});

const mergeEither = (a: Shape, b: Shape): Shape => ({
  tag: mergeTags(a.tag, b.tag),
  attrs: mergeRecords(
    a.attrs,
    b.attrs,
    (left, right) => ({
      optional: left.optional || right.optional,
      values: unite(left.values, right.values),
    }),
    (attr) => ({ ...attr, optional: true }),
  ),
  children: mergeRecords(
    a.children,
    b.children,
    (left, right) => ({
      optional: left.optional || right.optional,
      shape: mergeEither(left.shape, right.shape),
    }),
    (child) => ({ ...child, optional: true }),
  ),
  content: a.content || b.content,
});

/** one of the shapes describes the node */
export const mergeAny = (shapes: Shape[]): Shape =>
  shapes.length ? shapes.reduce(mergeEither) : newShape();

/** the shape may not describe the node at all, so nothing in it is certain */
export const asOptional = (shape: Shape): Shape => ({
  ...shape,
  attrs: Object.fromEntries(
    Object.entries(shape.attrs).map(([name, attr]) => [
      name,
      { ...attr, optional: true },
    ]),
  ),
  children: Object.fromEntries(
    Object.entries(shape.children).map(([tag, child]) => [
      tag,
      { optional: true, shape: asOptional(child.shape) },
    ]),
  ),
});
