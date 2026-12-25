import {
  parse,
  type CallExpression,
  type Expression,
  type FunctionDeclaration,
  type MemberExpression,
  type ObjectExpression,
  type SpreadElement,
} from "acorn";

/** the source of a WhatsApp Web module, or undefined when there is none */
export type LoadModule = (name: string) => string | undefined;

export interface Module {
  name: string;
  functions: Map<string, FunctionDeclaration>;
  objects: Map<string, ObjectExpression>;
  /** exported name → local name */
  exports: Map<string, string>;
}

export type Argument = Expression | SpreadElement;

/** modules other modules depend on but wa-diff doesn't have */
export const KNOWN_MISSING: ReadonlySet<string> = new Set([
  "WASmaxInMessageDeliverContentTypeTextOrReactionMixinGroup",
]);

/** `x.name` without brackets */
export const propertyName = (node: MemberExpression) =>
  !node.computed && node.property.type === "Identifier"
    ? node.property.name
    : undefined;

/** the module named by a call such as `o("WAWap")` */
export const importedModule = (node: Argument | MemberExpression["object"]) => {
  if (node.type !== "CallExpression" || node.arguments.length !== 1) {
    return undefined;
  }
  const { callee } = node;
  const [name] = node.arguments;
  if (callee.type !== "Identifier" || name?.type !== "Literal") {
    return undefined;
  }
  // `o` and `r` are the module loaders in every module's factory
  if (callee.name !== "o" && callee.name !== "r") {
    return undefined;
  }
  return typeof name.value === "string" ? name.value : undefined;
};

export const stringLiteral = (node: Argument | undefined) =>
  node?.type === "Literal" && typeof node.value === "string"
    ? node.value
    : undefined;

/** reads `__d(name, dependencies, function (t, n, r, o, a, i, l) {…}, flags)` */
export const readModule = (name: string, source: string): Module => {
  const parsed: Module = {
    name,
    functions: new Map(),
    objects: new Map(),
    exports: new Map(),
  };
  const [statement] = parse(source, { ecmaVersion: "latest" }).body;
  const define: CallExpression | undefined =
    statement?.type === "ExpressionStatement" &&
    statement.expression.type === "CallExpression"
      ? statement.expression
      : undefined;
  const factory = define?.arguments[2];
  if (
    factory?.type !== "FunctionExpression" ||
    stringLiteral(define?.arguments[0]) !== name
  ) {
    throw new Error("not a WhatsApp Web module");
  }

  const readExport = (node: Expression) => {
    if (node.type === "SequenceExpression") {
      node.expressions.forEach(readExport);
    } else if (
      node.type === "AssignmentExpression" &&
      node.left.type === "MemberExpression" &&
      node.right.type === "Identifier"
    ) {
      parsed.exports.set(propertyName(node.left) ?? "", node.right.name);
    } else if (node.type !== "Literal") {
      throw new Error(`unexpected ${node.type} at the top level`);
    }
  };

  for (const item of factory.body.body) {
    if (item.type === "FunctionDeclaration") {
      parsed.functions.set(item.id.name, item);
    } else if (item.type === "VariableDeclaration") {
      for (const { id, init } of item.declarations) {
        if (id.type === "Identifier" && init?.type === "ObjectExpression") {
          parsed.objects.set(id.name, init);
        }
      }
    } else if (item.type === "ExpressionStatement") {
      readExport(item.expression);
    } else {
      throw new Error(`unexpected ${item.type} at the top level`);
    }
  }
  return parsed;
};

/** loads modules once each, and adds the module's name to any error */
export class Modules {
  private readonly loaded = new Map<string, Module>();

  constructor(private readonly load: LoadModule) {}

  get(name: string): Module {
    const known = this.loaded.get(name);
    if (known) {
      return known;
    }
    const source = this.load(name);
    if (source === undefined) {
      throw new Error(`missing module ${name}`);
    }
    const parsed = within(name, () => readModule(name, source));
    this.loaded.set(name, parsed);
    return parsed;
  }

  /**
   * The values of an enum: its keys, which are what is sent. Null when the
   * module doesn't export it: wa-diff keeps modules WhatsApp removed, and
   * those can name enums that have changed since.
   */
  enumValues(moduleName: string, exportName: string): string[] | null {
    const parsed = this.get(moduleName);
    const local = parsed.exports.get(exportName);
    if (local === undefined) {
      return null;
    }
    const object = parsed.objects.get(local);
    if (!object) {
      throw new Error(`no enum ${exportName} in ${moduleName}`);
    }
    return object.properties.map((property) => {
      if (property.type === "Property" && !property.computed) {
        if (property.key.type === "Identifier") {
          return property.key.name;
        }
        if (property.key.type === "Literal") {
          return String(property.key.value);
        }
      }
      throw new Error(`unexpected key in ${moduleName}.${exportName}`);
    });
  }

  /** the exported function whose name is `prefix` plus the end of the module's name */
  entryPoint(parsed: Module, prefix: string) {
    const names = [...parsed.exports.keys()].filter(
      (name) =>
        name.startsWith(prefix) &&
        parsed.name.endsWith(name.slice(prefix.length)),
    );
    const name = names.sort((a, b) => b.length - a.length)[0];
    if (!name) {
      throw new Error(`no ${prefix}* function in ${parsed.name}`);
    }
    return name;
  }

  function(parsed: Module, exportName: string): FunctionDeclaration {
    const local = parsed.functions.get(parsed.exports.get(exportName) ?? "");
    if (!local) {
      throw new Error(`no function ${exportName} in ${parsed.name}`);
    }
    return local;
  }
}

/** runs `action`, prefixing the module's name to its errors */
export const within = <T>(name: string, action: () => T): T => {
  try {
    return action();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`${name}: ${message}`, { cause: error });
  }
};
