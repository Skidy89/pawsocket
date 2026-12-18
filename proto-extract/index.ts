import { parse, type Node } from "acorn";
import * as walk from "acorn-walk";
import * as fs from "node:fs/promises";
import * as path from "node:path";

interface AstNode extends Node {
  name?: string;
  value?: any;
  expression?: AstNode;
  expressions?: AstNode[];
  arguments?: AstNode[];
  argument?: AstNode;
  body?: any;
  left?: AstNode;
  right?: AstNode;
  object?: AstNode;
  property?: AstNode;
  properties?: AstNode[];
  key?: AstNode;
  elements?: AstNode[];
  operator?: string;
  id?: AstNode;
  callee?: AstNode;
}

type Primitive = string | number | boolean | null | undefined;

interface EnumValue {
  name: string;
  id: Primitive;
}

interface ProtoMember {
  name: string;
  id?: Primitive;
  type?: string;
  flags: string[];
  packed?: string;
  members?: ProtoMember[];
}

interface ProtoIdentifier {
  name: string;
  displayName?: string;
  alias?: string;
  enumValues?: EnumValue[];
  members?: ProtoMember[];
}

interface ModuleInfo {
  crossRefs: Array<{ alias: string | undefined; module: string }>;
  identifiers: Record<string, ProtoIdentifier>;
}

interface IndentationInfo {
  indentation?: string;
  members?: Set<string>;
}

interface SpecEntry {
  name: string;
  value: AstNode;
}

const BASE_URL = "https://web.whatsapp.com";

const REQUEST_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (X11; Linux x86_64; rv:100.0) Gecko/20100101 Firefox/100.0",
  "Sec-Fetch-Dest": "script",
  "Sec-Fetch-Mode": "no-cors",
  "Sec-Fetch-Site": "same-origin",
  Referer: `${BASE_URL}/`,
  Accept: "*/*",
  "Accept-Language": "en-US,en;q=0.5",
};

let whatsAppVersion = "latest";

const addPrefix = (lines: string[], prefix: string): string[] =>
  lines.map((line) => prefix + line);

const unspecName = (name: string): string =>
  name.endsWith("Spec") ? name.slice(0, -4) : name;

const unnestName = (name: string): string => name.split("$").at(-1)!;

const getNesting = (name: string): string =>
  name.split("$").slice(0, -1).join("$");

const getModuleName = (module: AstNode): string =>
  String(module.expression?.arguments?.[0]?.value);

const literalValue = (node?: AstNode): Primitive => {
  if (!node) {
    return undefined;
  }

  if (node.type === "Literal") {
    return node.value;
  }

  if (
    node.type === "UnaryExpression" &&
    node.operator === "-" &&
    node.argument?.type === "Literal" &&
    typeof node.argument.value === "number"
  ) {
    return -node.argument.value;
  }

  return undefined;
};

const extractAllExpressions = (node: AstNode): AstNode[] => {
  const expressions: AstNode[] = [node];
  const exp = node.expression;

  if (exp) {
    expressions.push(exp);
  }

  for (const arg of node.expression?.arguments ?? []) {
    const statements = arg?.body?.body;

    if (Array.isArray(statements)) {
      for (const statement of statements as AstNode[]) {
        expressions.push(...extractAllExpressions(statement));
      }
    }
  }

  const statements = node.body?.body;

  if (Array.isArray(statements)) {
    for (const statement of statements as AstNode[]) {
      if (statement.expression) {
        expressions.push(...extractAllExpressions(statement.expression));
      }
    }
  }

  for (const expression of node.expression?.expressions ?? []) {
    expressions.push(...extractAllExpressions(expression));
  }

  return expressions;
};

const fetchText = async (url: string, retries = 3): Promise<string> => {
  let lastError: unknown;

  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      const response = await fetch(url, {
        headers: REQUEST_HEADERS,
        signal: AbortSignal.timeout(60_000),
      });

      if (!response.ok) {
        throw new Error(`HTTP ${response.status} for ${url}`);
      }

      return await response.text();
    } catch (error) {
      lastError = error;

      if (attempt < retries) {
        await new Promise((resolve) => setTimeout(resolve, attempt * 1000));
      }
    }
  }

  throw lastError;
};

async function findAppModules(): Promise<AstNode[]> {
  const serviceWorker = await fetchText(`${BASE_URL}/sw.js`);

  const versions = [
    ...serviceWorker.matchAll(/client_revision\\":([\d\.]+),/g),
  ].map((match) => match[1]);

  const version = versions[0];

  whatsAppVersion = `2.3000.${version}`;

  console.log(`Current version: ${whatsAppVersion}`);

  const clearString = serviceWorker.replaceAll("/*BTDS*/", "");
  const scriptURLs = clearString.match(
    /(?<=importScripts\(["'])(.*?)(?=["']\);)/g,
  );

  if (!scriptURLs?.[0]) {
    throw new Error("Unable to find the bootstrap script URL");
  }

  const bootstrapURL = new URL(scriptURLs[0].replaceAll("\\", ""), BASE_URL)
    .href;

  console.info("Found source JS URL:", bootstrapURL);

  const qrData = await fetchText(bootstrapURL);

  const patchedQrData = qrData.replaceAll(
    "LimitSharing$Trigger",
    "LimitSharing$TriggerType",
  );

  const qrModules = parse(patchedQrData, {
    ecmaVersion: "latest",
    sourceType: "script",
  }).body as unknown as AstNode[];

  const result = qrModules.filter((module) =>
    extractAllExpressions(module).some(
      (expression) => expression?.left?.property?.name === "internalSpec",
    ),
  );

  if (!result.length) {
    console.warn(
      `Parsed ${qrModules.length} statements, ${(patchedQrData.match(/internalSpec/g) ?? []).length} internalSpec occurrences, none matched`,
    );
  }

  return result;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const strict = args.includes("--strict");
  const destinationPath = path.resolve(
    args.find((arg) => !arg.startsWith("--")) ?? "../WAProto/WAProto.proto",
  );

  const modules = await findAppModules();

  if (!modules.length) {
    throw new Error("No protobuf modules found");
  }

  const modulesInfo: Record<string, ModuleInfo> = {};
  const moduleIndentationMap: Record<string, IndentationInfo> = {};
  let unknownCount = 0;

  for (const module of modules) {
    const moduleName = getModuleName(module);
    const info: ModuleInfo = { crossRefs: [], identifiers: {} };

    modulesInfo[moduleName] = info;

    walk.simple(module as unknown as Node, {
      AssignmentExpression(node) {
        const assignment = node as unknown as AstNode;

        if (
          assignment.right?.type === "CallExpression" &&
          assignment.right.arguments?.length === 1 &&
          assignment.right.arguments[0]!.type !== "ObjectExpression"
        ) {
          info.crossRefs.push({
            alias: assignment.left?.name,
            module: assignment.right.arguments[0]!.value,
          });
        }
      },
    });
  }

  for (const module of modules) {
    const modInfo = modulesInfo[getModuleName(module)]!;
    const assignments: AstNode[] = [];

    walk.simple(module as unknown as Node, {
      AssignmentExpression(node) {
        const left = (node as unknown as AstNode).left;
        const name = left?.property?.name;

        if (
          left &&
          name &&
          name !== "internalSpec" &&
          name !== "internalDefaults" &&
          name !== "name"
        ) {
          assignments.push(left);
        }
      },
    });

    const makeBlankIdent = (assignment: AstNode): [string, ProtoIdentifier] => {
      const key = unspecName(assignment.property!.name!);
      const indentation = getNesting(key);

      moduleIndentationMap[key] ??= {};
      moduleIndentationMap[key].indentation = indentation;

      if (indentation.length) {
        moduleIndentationMap[indentation] ??= {};
        moduleIndentationMap[indentation].members ??= new Set();
        moduleIndentationMap[indentation].members!.add(key);
      }

      return [key, { name: key }];
    };

    modInfo.identifiers = Object.fromEntries(
      assignments.map(makeBlankIdent).reverse(),
    );

    const enumAliases: Record<string, EnumValue[]> = {};

    const toEnumValues = (properties: AstNode[]): EnumValue[] =>
      properties.map((item) => ({
        name: String(item.key?.name ?? item.key?.value),
        id: literalValue(item.value as AstNode),
      }));

    walk.ancestor(module as unknown as Node, {
      Property(node, anc: any[]) {
        const property = node as unknown as AstNode;
        const fatherNode = anc[anc.length - 3] as AstNode | undefined;
        const fatherFather = anc[anc.length - 4] as AstNode | undefined;

        if (
          fatherNode?.type === "AssignmentExpression" &&
          fatherNode.left?.property?.name === "internalSpec" &&
          fatherNode.right?.properties?.length
        ) {
          enumAliases[String(fatherNode.left.name)] = toEnumValues(
            fatherNode.right.properties,
          );
        } else if (
          property.key?.name &&
          fatherNode?.arguments?.length &&
          fatherNode.arguments[0]?.properties
        ) {
          const nameAlias = fatherFather?.left?.name || fatherFather?.id?.name;

          if (nameAlias) {
            enumAliases[nameAlias] = toEnumValues(
              fatherNode.arguments[0].properties,
            );
          }
        }
      },
    });

    walk.simple(module as unknown as Node, {
      AssignmentExpression(node) {
        const assignment = node as unknown as AstNode;
        const name = assignment.left?.property?.name;

        if (assignment.left?.type !== "MemberExpression" || !name) {
          return;
        }

        const ident = modInfo.identifiers[unspecName(name)];

        if (ident) {
          ident.alias = assignment.right?.name;
          ident.enumValues = enumAliases[String(ident.alias)];
        }
      },
    });
  }

  for (const module of modules) {
    const modInfo = modulesInfo[getModuleName(module)]!;
    const aliasIndex = new Map<string, ProtoIdentifier>();

    for (const ident of Object.values(modInfo.identifiers)) {
      if (ident.alias !== undefined && !aliasIndex.has(ident.alias)) {
        aliasIndex.set(ident.alias, ident);
      }
    }

    const findByAlias = (alias?: string): ProtoIdentifier | undefined =>
      alias === undefined ? undefined : aliasIndex.get(alias);

    walk.simple(module as unknown as Node, {
      AssignmentExpression(node) {
        const assignment = node as unknown as AstNode;

        if (
          assignment.left?.type !== "MemberExpression" ||
          assignment.left.property?.name !== "internalSpec" ||
          assignment.right?.type !== "ObjectExpression"
        ) {
          return;
        }

        const targetIdent = findByAlias(assignment.left.object?.name);

        if (!targetIdent) {
          console.warn(
            `found message specification for unknown identifier alias: ${assignment.left.object?.name}`,
          );
          return;
        }

        const constraints: SpecEntry[] = [];
        const rawMembers: SpecEntry[] = [];

        for (const property of assignment.right.properties ?? []) {
          const name = String(
            property.key?.type === "Identifier"
              ? property.key.name
              : property.key?.value,
          );
          const entry = { name, value: property.value as AstNode };

          (name.startsWith("__") ? constraints : rawMembers).push(entry);
        }

        const unwrapBinaryOr = (expression: AstNode): AstNode[] =>
          expression.type === "BinaryExpression" &&
          expression.operator === "|" &&
          expression.left &&
          expression.right
            ? [
                ...unwrapBinaryOr(expression.left),
                ...unwrapBinaryOr(expression.right),
              ]
            : [expression];

        const members: ProtoMember[] = [];

        for (const { name, value } of rawMembers) {
          const elements = value?.elements ?? [];
          let type: string | undefined;
          const flags: string[] = [];

          if (!elements[1]) {
            continue;
          }

          for (const m of unwrapBinaryOr(elements[1])) {
            if (
              m.type === "MemberExpression" &&
              m.object?.type === "MemberExpression"
            ) {
              if (m.object.property?.name === "TYPES") {
                type = m.property?.name?.toLowerCase();

                if (type === "map" && elements[2]?.type === "ArrayExpression") {
                  const subElements = elements[2].elements ?? [];
                  const subtypes = subElements.map((element) =>
                    element?.property?.name
                      ? element.property.name.toLowerCase()
                      : (findByAlias(element?.name)?.name ?? "unknown"),
                  );

                  type = `map<${subtypes.join(", ")}>`;
                }
              } else if (m.object.property?.name === "FLAGS") {
                const flag = m.property?.name?.toLowerCase();

                if (flag) {
                  flags.push(flag);
                }
              }
            }
          }

          if ((type === "message" || type === "enum") && elements[2]) {
            const reference = elements[2];
            const currLoc = ` from member '${name}' of message ${targetIdent.name}'`;

            if (reference.type === "Identifier") {
              type = findByAlias(reference.name)?.name;

              if (!type) {
                console.warn(
                  `unable to find reference of alias '${reference.name}'${currLoc}`,
                );
              }
            } else if (reference.type === "MemberExpression") {
              const referenceName = reference.property?.name;

              const crossRef = modInfo.crossRefs.find(
                (item) =>
                  item.alias === reference.object?.name ||
                  reference.object?.left?.name ||
                  reference.object?.callee?.name,
              );

              if (
                elements[1]?.property?.name === "ENUM" &&
                referenceName?.includes("Type")
              ) {
                type = unspecName(referenceName);
              } else if (referenceName?.includes("Spec")) {
                type = unspecName(referenceName);
              } else if (
                referenceName &&
                crossRef &&
                crossRef.module !== "$InternalEnum" &&
                modulesInfo[crossRef.module]?.identifiers[
                  unspecName(referenceName)
                ]
              ) {
                type = unspecName(referenceName);
              } else {
                console.warn(
                  `unable to find reference of alias to other module '${reference.object?.name}' or to message ${referenceName} of this module${currLoc}`,
                );
              }
            }
          }

          members.push({ name, id: elements[0]?.value, type, flags });
        }

        for (const constraint of constraints) {
          if (
            constraint.name !== "__oneofs__" ||
            constraint.value?.type !== "ObjectExpression"
          ) {
            continue;
          }

          const newOneOfs: ProtoMember[] = (
            constraint.value.properties ?? []
          ).map((group) => {
            const groupMembers: ProtoMember[] = [];

            for (const element of (group.value?.elements ?? []) as AstNode[]) {
              const index = members.findIndex(
                (member) => member.name === element.value,
              );

              if (index >= 0) {
                groupMembers.push(...members.splice(index, 1));
              }
            }

            return {
              name: String(group.key?.name),
              type: "__oneof__",
              flags: [],
              members: groupMembers,
            };
          });

          members.push(...newOneOfs);
        }

        targetIdent.members = members;
      },
    });
  }

  const decodedProtoMap: Record<string, string> = {};
  const spaceIndent = " ".repeat(4);

  for (const module of modules) {
    const modInfo = modulesInfo[getModuleName(module)]!;
    const identifiers = Object.values(modInfo.identifiers);

    const stringifyEnum = (ident: ProtoIdentifier): string[] => [
      `enum ${ident.displayName || ident.name} {`,
      ...addPrefix(
        (ident.enumValues ?? []).map((v) => `${v.name} = ${v.id};`),
        spaceIndent,
      ),
      "}",
    ];

    const stringifyMessageSpecMember = (
      info: ProtoMember,
      completeFlags: boolean,
      parentName?: string,
    ): string[] => {
      if (info.type === "__oneof__") {
        return [
          `oneof ${info.name} {`,
          ...addPrefix(
            (info.members ?? []).flatMap((m) =>
              stringifyMessageSpecMember(m, false),
            ),
            spaceIndent,
          ),
          "}",
        ];
      }

      const packedIndex = info.flags.indexOf("packed");

      if (packedIndex >= 0) {
        info.flags.splice(packedIndex, 1);
        info.packed = " [packed=true]";
      }

      if (!info.type) {
        unknownCount++;
      }

      const type = info.type ?? "unknown";

      if (completeFlags && info.flags.length === 0 && !type.includes("map")) {
        info.flags.push("optional");
      }

      const indentation = moduleIndentationMap[type]?.indentation;
      let typeName = unnestName(type);

      if (indentation !== parentName && indentation) {
        typeName = `${indentation.replaceAll("$", ".")}.${typeName}`;
      }

      return [
        `${info.flags.join(" ") + (info.flags.length === 0 ? "" : " ")}${typeName} ${info.name} = ${info.id}${info.packed || ""};`,
      ];
    };

    const stringifyMessageSpec = (ident: ProtoIdentifier): string[] => {
      const nested = moduleIndentationMap[ident.name]?.members;
      const result: string[] = [
        `message ${ident.displayName || ident.name} {`,
        ...addPrefix(
          (ident.members ?? []).flatMap((m) =>
            stringifyMessageSpecMember(m, true, ident.name),
          ),
          spaceIndent,
        ),
      ];

      if (nested?.size) {
        for (const memberName of Array.from(nested).sort()) {
          const entity = modInfo.identifiers[memberName];

          if (entity) {
            result.push(
              ...addPrefix(
                getEntity({
                  ...entity,
                  displayName: entity.name.slice(ident.name.length + 1),
                }),
                spaceIndent,
              ),
            );
          } else {
            console.log("missing nested entity ", memberName);
          }
        }
      }

      result.push("}", "");

      return result;
    };

    const getEntity = (ident: ProtoIdentifier): string[] => {
      if (ident.members) {
        return stringifyMessageSpec(ident);
      }

      if (ident.enumValues?.length) {
        return stringifyEnum(ident);
      }

      unknownCount++;

      return [`// Unknown entity ${ident.name}`];
    };

    for (const ident of identifiers) {
      if (!moduleIndentationMap[ident.name]?.indentation?.length) {
        decodedProtoMap[ident.name] = getEntity(ident).join("\n");
      }
    }
  }

  const sortedStr = Object.keys(decodedProtoMap)
    .sort()
    .map((name) => decodedProtoMap[name])
    .join("\n");

  const decodedProtoStr = `syntax = "proto2";\npackage proto;\n\n/// WhatsApp Version: ${whatsAppVersion}\n\n${sortedStr}`;

  if (unknownCount) {
    console.warn(`Unresolved types or entities: ${unknownCount}`);

    if (strict) {
      throw new Error("Refusing to write output with unresolved types");
    }
  }

  const previous = await fs
    .readFile(destinationPath, "utf8")
    .catch(() => undefined);

  if (previous === decodedProtoStr) {
    console.log("No changes in the protobuf schema");
    return;
  }

  await fs.mkdir(path.dirname(destinationPath), { recursive: true });
  await fs.writeFile(destinationPath, decodedProtoStr);

  console.log(`Extracted protobuf schema to "${destinationPath}"`);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
