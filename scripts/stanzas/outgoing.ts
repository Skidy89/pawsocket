import type { Expression, FunctionDeclaration, ObjectExpression } from "acorn";
import {
  importedModule,
  Modules,
  propertyName,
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
import { S_WHATSAPP_NET } from "../../src";

/** what an expression stands for; undefined for data the caller passes in */
type Value =
  | { kind: "node"; shape: Shape; optional: boolean }
  | { kind: "module"; name: string }
  | { kind: "nothing" }
  | undefined;

type Scope = { module: Module; variables: Map<string, Value> };

const node = (shape: Shape, optional = false): Value => ({
  kind: "node",
  shape,
  optional,
});

/** turns `WASmaxOut*` builders into shapes by following their calls, without running them */
export class OutgoingParser {
  private readonly modules: Modules;

  constructor(load: LoadModule) {
    this.modules = new Modules(load);
  }

  parse(root: string): Shape {
    const module = this.modules.get(root);
    const name = this.modules.entryPoint(module, "make");
    const shape = this.callExport(module, name, []);
    const { id } = shape.attrs;
    // query() gives an iq its id
    if (shape.tag === "iq" && id) {
      shape.attrs["id"] = { ...id, optional: true };
    }
    return shape;
  }

  private callExport(module: Module, name: string, args: Value[]) {
    return this.call(module, this.modules.function(module, name), args);
  }

  private call(module: Module, fn: FunctionDeclaration, args: Value[]): Shape {
    return within(module.name, () => {
      const scope: Scope = { module, variables: new Map() };
      fn.params.forEach((param, index) => {
        if (param.type !== "Identifier") {
          throw new Error(`unexpected ${param.type}`);
        }
        scope.variables.set(param.name, args[index]);
      });

      const branches: Shape[] = [];
      for (const statement of fn.body.body) {
        if (statement.type === "VariableDeclaration") {
          for (const { id, init } of statement.declarations) {
            if (id.type !== "Identifier") {
              throw new Error(`unexpected ${id.type}`);
            }
            if (init) {
              scope.variables.set(id.name, this.evaluate(scope, init));
            }
          }
        } else if (
          statement.type === "IfStatement" &&
          statement.consequent.type === "ReturnStatement" &&
          !statement.alternate
        ) {
          branches.push(this.nodeFrom(scope, statement.consequent.argument));
        } else if (statement.type === "ReturnStatement") {
          branches.push(this.nodeFrom(scope, statement.argument));
        } else if (statement.type !== "ThrowStatement") {
          throw new Error(`unexpected ${statement.type}`);
        }
      }
      if (!branches.length) {
        throw new Error("a builder that returns nothing");
      }
      return mergeAny(branches);
    });
  }

  private nodeFrom(scope: Scope, expression: Argument | null | undefined) {
    const value = expression ? this.evaluate(scope, expression) : undefined;
    if (value?.kind !== "node") {
      throw new Error("expected a node");
    }
    return value.shape;
  }

  private evaluate(scope: Scope, expression: Argument): Value {
    switch (expression.type) {
      case "Identifier":
        return scope.variables.get(expression.name);
      case "Literal":
        return expression.value === null ? { kind: "nothing" } : undefined;
      case "MemberExpression":
        return undefined;
      case "AssignmentExpression": {
        const value = this.evaluate(scope, expression.right);
        if (expression.left.type === "Identifier") {
          scope.variables.set(expression.left.name, value);
        }
        return value;
      }
      case "ParenthesizedExpression":
        return this.evaluate(scope, expression.expression);
      case "CallExpression": {
        const imported = importedModule(expression);
        if (imported) {
          return { kind: "module", name: imported };
        }
        const { callee, arguments: args } = expression;
        if (callee.type === "Identifier") {
          return node(this.callLocal(scope, callee, args));
        }
        if (
          callee.type === "MemberExpression" &&
          callee.object.type !== "Super"
        ) {
          const target = this.evaluate(scope, callee.object);
          const name = propertyName(callee);
          if (target?.kind === "module" && name) {
            return this.callImported(scope, target.name, name, args);
          }
        }
      }
    }
    throw new Error(`unexpected ${expression.type}`);
  }

  private callLocal(scope: Scope, callee: Expression, args: Argument[]) {
    const fn =
      callee.type === "Identifier"
        ? scope.module.functions.get(callee.name)
        : undefined;
    if (!fn) {
      throw new Error("call to an unknown function");
    }
    return this.call(
      scope.module,
      fn,
      args.map((arg) => this.evaluate(scope, arg)),
    );
  }

  private callImported(
    scope: Scope,
    moduleName: string,
    name: string,
    args: Argument[],
  ): Value {
    if (moduleName.startsWith("WASmaxOut")) {
      const values = args.map((arg) => this.evaluate(scope, arg));
      return node(this.callExport(this.modules.get(moduleName), name, values));
    }
    const [first, second, third] = args;
    switch (`${moduleName}.${name}`) {
      case "WASmaxJsx.smax":
        return node(this.readNode(scope, args));
      case "WASmaxMixins.mergeStanzas":
        return node(
          mergeAll(this.nodeFrom(scope, first), this.nodeFrom(scope, second)),
        );
      case "WASmaxMixins.optionalMerge": {
        const target = this.nodeFrom(scope, second);
        // on a blank node, so only what the mixin adds becomes optional
        const added = this.callReference(scope, first, [node(newShape())]);
        return node(mergeAll(target, asOptional(added)));
      }
      case "WASmaxChildren.REPEATED_CHILD":
      case "WASmaxChildren.REPEATED_CHILD_COUNT": {
        if (third?.type !== "Literal" || typeof third.value !== "number") {
          throw new Error(`${name} without a minimum`);
        }
        return node(this.callReference(scope, first, []), third.value === 0);
      }
      case "WASmaxChildren.OPTIONAL_CHILD":
      case "WASmaxChildren.HAS_OPTIONAL_CHILD":
      case "WASmaxChildren.HOMOGENEOUS_CHILD":
      case "WASmaxChildren.HOMOGENEOUS_CHILD_COUNT":
        return node(this.callReference(scope, first, []), true);
    }
    throw new Error(`unknown helper ${moduleName}.${name}`);
  }

  /** calls a function that was passed as an argument */
  private callReference(
    scope: Scope,
    reference: Argument | undefined,
    args: Value[],
  ): Shape {
    if (reference?.type === "Identifier") {
      const fn = scope.module.functions.get(reference.name);
      if (fn) {
        return this.call(scope.module, fn, args);
      }
    }
    if (reference?.type === "MemberExpression") {
      const moduleName = importedModule(reference.object);
      const name = propertyName(reference);
      if (moduleName?.startsWith("WASmaxOut") && name) {
        return this.callExport(this.modules.get(moduleName), name, args);
      }
    }
    throw new Error("expected a builder function");
  }

  /** `smax(tag, attrs, ...children)` */
  private readNode(scope: Scope, [tag, attrs, ...children]: Argument[]): Shape {
    if (tag?.type !== "Literal" || typeof tag.value !== "string") {
      throw new Error("a node without a tag");
    }
    const shape = newShape(tag.value);
    if (attrs?.type === "ObjectExpression") {
      shape.attrs = this.readAttrs(attrs);
    } else if (attrs && !(attrs.type === "Literal" && attrs.value === null)) {
      throw new Error(`unexpected ${attrs.type} as attributes`);
    }
    return children.reduce((parent, argument) => {
      const child = this.evaluate(scope, argument);
      if (child?.kind === "nothing") {
        return parent;
      }
      // data passed in by the caller
      if (child?.kind !== "node") {
        return { ...parent, content: true };
      }
      const { shape: childShape, optional } = child;
      return mergeAll(parent, {
        ...newShape(),
        children: { [childShape.tag]: { optional, shape: childShape } },
      });
    }, shape);
  }

  private readAttrs(object: ObjectExpression) {
    const attrs: Record<string, Attr> = {};
    for (const property of object.properties) {
      const key =
        property.type === "Property" && !property.computed
          ? property.key
          : undefined;
      const name =
        key?.type === "Identifier"
          ? key.name
          : key?.type === "Literal"
            ? String(key.value)
            : undefined;
      if (property.type !== "Property" || name === undefined) {
        throw new Error("unexpected attribute name");
      }
      attrs[name] = this.readAttr(property.value);
    }
    return attrs;
  }

  private readAttr(value: Expression): Attr {
    const anything: Attr = { optional: false, values: null };
    if (value.type === "Literal") {
      return { optional: false, values: [String(value.value)] };
    }
    if (value.type === "Identifier") {
      return anything;
    }
    if (
      value.type === "MemberExpression" &&
      importedModule(value.object) === "WAWap" &&
      propertyName(value) === "S_WHATSAPP_NET"
    ) {
      return { optional: false, values: [S_WHATSAPP_NET] };
    }
    if (
      value.type === "CallExpression" &&
      value.callee.type === "MemberExpression"
    ) {
      const moduleName = importedModule(value.callee.object);
      const name = propertyName(value.callee);
      if (moduleName === "WAWap") {
        return anything;
      }
      if (moduleName === "WASmaxAttrs" && name === "OPTIONAL") {
        return { optional: true, values: null };
      }
      const [literal] = value.arguments;
      if (
        moduleName === "WASmaxAttrs" &&
        name === "OPTIONAL_LITERAL" &&
        literal?.type === "Literal"
      ) {
        return { optional: true, values: [String(literal.value)] };
      }
      throw new Error(`unknown helper ${moduleName}.${name}`);
    }
    throw new Error(`unexpected ${value.type} as an attribute`);
  }
}
