import type {
  CallExpression,
  Expression,
  FunctionDeclaration,
  Statement,
} from "acorn";
import {
  importedModule,
  KNOWN_MISSING,
  Modules,
  propertyName,
  stringLiteral,
  within,
  type Argument,
  type LoadModule,
  type Module,
} from "./module";
import {
  asOptional,
  mergeAll,
  mergeAny,
  newShape,
  type Attr,
  type Shape,
} from "./shape";

const UTILS = "WASmaxParseUtils";
const JID = "WASmaxParseJid";
const REFERENCE = "WASmaxParseReference";
const RESULT = "WAResultOrError";

const STRING_ATTRS = new Set([
  "attrString",
  "attrInt",
  "attrIntRange",
  "attrStanzaId",
  "attrCallId",
]);
const CONTENT = new Set([
  "contentBytes",
  "contentBytesRange",
  "contentLiteralBytes",
  "contentString",
  "contentStringEnum",
  "contentInt",
  "literalContent",
]);

/**
 * What a failed check means for the function that made it:
 * - `required`: it fails too
 * - `alternative`: it tries the next one
 * - `optional`: nothing
 */
type Use = "required" | "alternative" | "optional";

/** a mixin's shape, waiting to be merged into the node it was called on */
interface Pending {
  node: Shape;
  shape: Shape;
  use: Use;
}

interface Scope {
  module: Module;
  /** variables holding a node, or a result whose `.value` is one */
  nodes: Map<string, Shape>;
  uses: Map<string, Use>;
  /** in the order they were first seen, so parents come before their children */
  seen: Shape[];
  pending: Pending[];
}

const isSuccessOf = (node: Argument): string | undefined =>
  node.type === "MemberExpression" &&
  propertyName(node) === "success" &&
  node.object.type === "Identifier"
    ? node.object.name
    : undefined;

const callTo = (node: Argument, moduleName: string, name?: string) =>
  node.type === "CallExpression" &&
  node.callee.type === "MemberExpression" &&
  importedModule(node.callee.object) === moduleName &&
  (name === undefined || propertyName(node.callee) === name);

const isMakeResult = (node: Argument) =>
  callTo(node, RESULT, "makeResult") ||
  (node.type === "MemberExpression" &&
    importedModule(node.object) === UTILS &&
    propertyName(node) === "voidSuccess");

/** the `return` of an `if`, with or without braces */
const returned = (statement: Statement) => {
  const inner =
    statement.type === "BlockStatement" && statement.body.length === 1
      ? statement.body[0]
      : statement;
  return inner?.type === "ReturnStatement" ? inner.argument : undefined;
};

/** finds how each result is used; throws on any statement it doesn't know */
const findUses = (body: Statement[]) => {
  const uses = new Map<string, Use>();
  for (const statement of body) {
    if (statement.type === "VariableDeclaration") {
      continue;
    }
    if (statement.type === "IfStatement" && !statement.alternate) {
      const { test } = statement;
      const value = returned(statement.consequent);
      if (value && test.type === "UnaryExpression" && test.operator === "!") {
        const name = isSuccessOf(test.argument);
        if (name && value.type === "Identifier" && value.name === name) {
          uses.set(name, "required");
          continue;
        }
      }
      const name = isSuccessOf(test);
      if (name && value && isMakeResult(value)) {
        uses.set(name, "alternative");
        continue;
      }
    } else if (statement.type === "ReturnStatement" && statement.argument) {
      const { argument } = statement;
      // a mixin called in the return itself is read with the calls
      if (isMakeResult(argument) || argument.type === "CallExpression") {
        continue;
      }
      if (argument.type === "SequenceExpression") {
        const [test, value] = argument.expressions;
        const name = test && isSuccessOf(test);
        if (name && value?.type === "Identifier" && value.name === name) {
          uses.set(name, "required");
          continue;
        }
      }
      if (
        argument.type === "ConditionalExpression" &&
        isMakeResult(argument.consequent)
      ) {
        const name = isSuccessOf(argument.test);
        const { alternate } = argument;
        if (
          name &&
          alternate.type === "Identifier" &&
          alternate.name === name
        ) {
          uses.set(name, "required");
          continue;
        }
        if (name && callTo(alternate, UTILS, "errorMixinDisjunction")) {
          uses.set(name, "alternative");
          continue;
        }
      }
    }
    throw new Error(`unexpected ${statement.type}`);
  }
  return uses;
};

/** turns `WASmaxIn*` parsers into shapes by following their calls, without running them */
export class IncomingParser {
  private readonly modules: Modules;
  private readonly parsed = new Map<FunctionDeclaration, Shape>();

  constructor(load: LoadModule) {
    this.modules = new Modules(load);
  }

  parse(root: string): Shape {
    const module = this.modules.get(root);
    return this.parseExport(module, this.modules.entryPoint(module, "parse"));
  }

  private parseExport(module: Module, name: string) {
    return this.parseFunction(module, this.modules.function(module, name));
  }

  private parseFunction(module: Module, fn: FunctionDeclaration): Shape {
    let shape = this.parsed.get(fn);
    if (!shape) {
      shape = within(module.name, () => this.readFunction(module, fn));
      this.parsed.set(fn, shape);
    }
    return structuredClone(shape);
  }

  private readFunction(module: Module, fn: FunctionDeclaration): Shape {
    const [param] = fn.params;
    if (param?.type !== "Identifier") {
      throw new Error("a parser takes a node");
    }
    const root = newShape();
    const scope: Scope = {
      module,
      nodes: new Map([[param.name, root]]),
      uses: findUses(fn.body.body),
      seen: [root],
      pending: [],
    };
    for (const statement of fn.body.body) {
      if (statement.type === "VariableDeclaration") {
        for (const { id, init } of statement.declarations) {
          if (!init) {
            continue;
          }
          if (id.type !== "Identifier") {
            throw new Error(`unexpected ${id.type}`);
          }
          if (init.type !== "CallExpression") {
            throw new Error(`unexpected ${init.type} in a variable`);
          }
          const use = scope.uses.get(id.name) ?? "optional";
          const node = this.readCall(scope, init, use);
          if (node) {
            scope.nodes.set(id.name, node);
          }
        }
      } else if (
        statement.type === "ReturnStatement" &&
        statement.argument?.type === "CallExpression" &&
        !isMakeResult(statement.argument)
      ) {
        this.readCall(scope, statement.argument, "required");
      }
    }
    // children first: merging replaces what a node holds
    for (const node of scope.seen.reverse()) {
      this.mergePending(scope, node);
    }
    return root;
  }

  private mergePending({ pending }: Scope, node: Shape) {
    const alternatives: Shape[] = [];
    let merged = node;
    for (const { node: target, shape, use } of pending) {
      if (target !== node) {
        continue;
      }
      if (use === "alternative") {
        alternatives.push(shape);
      } else {
        merged = mergeAll(
          merged,
          use === "optional" ? asOptional(shape) : shape,
        );
      }
    }
    if (alternatives.length) {
      merged = mergeAll(merged, mergeAny(alternatives));
    }
    Object.assign(node, merged);
  }

  /** applies one call to the scope's nodes; returns the child it looked up, if any */
  private readCall(
    scope: Scope,
    call: CallExpression,
    use: Use,
  ): Shape | undefined {
    const { callee } = call;
    if (callee.type === "Identifier") {
      const fn = this.localFunction(scope, callee);
      this.addPending(scope, call, use, () =>
        this.parseFunction(scope.module, fn),
      );
      return undefined;
    }
    const moduleName =
      callee.type === "MemberExpression"
        ? importedModule(callee.object)
        : undefined;
    const name =
      callee.type === "MemberExpression" ? propertyName(callee) : undefined;
    if (!moduleName || !name) {
      throw new Error("unexpected call");
    }

    if (moduleName === REFERENCE) {
      return undefined;
    } // reads the request we sent
    if (moduleName.startsWith("WASmaxIn")) {
      if (KNOWN_MISSING.has(moduleName)) {
        return undefined;
      }
      this.addPending(scope, call, use, () =>
        this.parseExport(this.modules.get(moduleName), name),
      );
      return undefined;
    }
    if (moduleName !== UTILS && moduleName !== JID) {
      throw new Error(`unknown helper ${moduleName}.${name}`);
    }
    if (use !== "required") {
      throw new Error(`the result of ${name} isn't checked`);
    }
    return this.readHelper(scope, moduleName, name, call.arguments);
  }

  private addPending(
    scope: Scope,
    call: CallExpression,
    use: Use,
    read: () => Shape,
  ) {
    const node = this.nodeOf(scope, call.arguments[0]);
    scope.pending.push({ node, shape: read(), use });
  }

  private readHelper(
    scope: Scope,
    moduleName: string,
    name: string,
    args: Argument[],
  ): Shape | undefined {
    const attr = this.readAttr(moduleName, name, args);
    if (attr) {
      const { attrs } = this.nodeOf(scope, attr.node);
      const { [attr.name]: known } = attrs;
      const single = { ...newShape(), attrs: { [attr.name]: attr.attr } };
      attrs[attr.name] = known
        ? mergeAll({ ...newShape(), attrs: { [attr.name]: known } }, single)
            .attrs[attr.name]!
        : attr.attr;
      return undefined;
    }
    if (moduleName === UTILS) {
      // `literalContent(helper, node, value)`
      const node = this.nodeOf(scope, args[name === "literalContent" ? 1 : 0]);
      if (CONTENT.has(name)) {
        node.content = true;
        return undefined;
      }
      const tag = stringLiteral(args[1]);
      if (tag !== undefined) {
        switch (name) {
          case "assertTag":
            if (node.tag && node.tag !== tag) {
              throw new Error(`<${node.tag}> can't also be <${tag}>`);
            }
            node.tag = tag;
            return undefined;
          case "flattenedChildWithTag":
            return this.addChild(scope, node, tag, false);
          case "optionalChild":
            return this.addChild(scope, node, tag, true);
          case "optionalChildWithTag":
          case "mapHomogeneousChildrenWithTag":
          case "countHomogeneousChildrenWithTag":
            this.describeChild(scope, node, tag, true, args[2]);
            return undefined;
          case "childWithTag":
            this.describeChild(scope, node, tag, false, args[2]);
            return undefined;
          case "mapChildrenWithTag":
          case "countChildrenWithTag": {
            const min = args[2];
            if (min?.type !== "Literal" || typeof min.value !== "number") {
              throw new Error(`${name} without a minimum`);
            }
            this.describeChild(scope, node, tag, min.value === 0, args[4]);
            return undefined;
          }
        }
      }
    }
    throw new Error(`unknown helper ${moduleName}.${name}`);
  }

  /** reads an attribute check; undefined when the helper isn't one */
  private readAttr(
    moduleName: string,
    name: string,
    args: Argument[],
  ): { node: Argument; name: string; attr: Attr } | undefined {
    const at = (index: number, values: Attr["values"], optional = false) => {
      const node = args[index];
      const attrName = stringLiteral(args[index + 1]);
      if (!node || attrName === undefined) {
        throw new Error(`${name} without an attribute name`);
      }
      return { node, name: attrName, attr: { optional, values } };
    };

    if (moduleName === JID) {
      if (name === "literalJid") {
        return at(1, this.literalValues(args[3]));
      }
      if (/^attr\w*Jid/.test(name)) {
        return at(0, null);
      }
      return undefined;
    }
    if (STRING_ATTRS.has(name)) {
      return at(0, null);
    }
    switch (name) {
      case "attrStringEnum":
        return at(0, this.enumValues(args[2]));
      case "literal":
        return at(1, this.literalValues(args[3]));
      case "optionalLiteral":
        return at(1, this.literalValues(args[3]), true);
      case "optional": {
        const [helper, ...rest] = args;
        const inner =
          helper?.type === "MemberExpression"
            ? importedModule(helper.object)
            : undefined;
        const innerName =
          helper?.type === "MemberExpression"
            ? propertyName(helper)
            : undefined;
        const read =
          inner && innerName && this.readAttr(inner, innerName, rest);
        if (!read) {
          throw new Error(`unknown helper ${inner}.${innerName}`);
        }
        return { ...read, attr: { ...read.attr, optional: true } };
      }
    }
    return undefined;
  }

  /** a value compared with a variable could be anything */
  private literalValues(node: Argument | undefined): Attr["values"] {
    return node?.type === "Literal" ? [String(node.value)] : null;
  }

  private enumValues(node: Argument | undefined) {
    if (node?.type === "MemberExpression") {
      const moduleName = importedModule(node.object);
      const name = propertyName(node);
      if (moduleName && name) {
        return this.modules.enumValues(moduleName, name);
      }
    }
    throw new Error("attrStringEnum without an enum");
  }

  private addChild(
    scope: Scope,
    parent: Shape,
    tag: string,
    optional: boolean,
  ) {
    const child = (parent.children[tag] ??= { optional, shape: newShape(tag) });
    child.optional &&= optional;
    if (!scope.seen.includes(child.shape)) {
      scope.seen.push(child.shape);
    }
    return child.shape;
  }

  private describeChild(
    scope: Scope,
    parent: Shape,
    tag: string,
    optional: boolean,
    parser: Argument | undefined,
  ) {
    const node = this.addChild(scope, parent, tag, optional);
    scope.pending.push({
      node,
      shape: this.childParser(scope, parser),
      use: "required",
    });
  }

  private childParser(scope: Scope, parser: Argument | undefined): Shape {
    if (parser?.type === "Identifier") {
      return this.parseFunction(
        scope.module,
        this.localFunction(scope, parser),
      );
    }
    if (parser?.type === "MemberExpression") {
      const moduleName = importedModule(parser.object);
      const name = propertyName(parser);
      // accepts any child with the tag
      if (moduleName === RESULT && name === "makeResult") {
        return newShape();
      }
      if (moduleName?.startsWith("WASmaxIn") && name) {
        return this.parseExport(this.modules.get(moduleName), name);
      }
    }
    throw new Error("a child without a parser");
  }

  private localFunction({ module }: Scope, node: Expression) {
    const fn =
      node.type === "Identifier" ? module.functions.get(node.name) : undefined;
    if (!fn) {
      throw new Error("call to an unknown function");
    }
    return fn;
  }

  private nodeOf({ nodes }: Scope, argument: Argument | undefined): Shape {
    const variable =
      argument?.type === "MemberExpression" &&
      propertyName(argument) === "value"
        ? argument.object
        : argument;
    const node =
      variable?.type === "Identifier" ? nodes.get(variable.name) : undefined;
    if (!node) {
      throw new Error("expected a node");
    }
    return node;
  }
}
