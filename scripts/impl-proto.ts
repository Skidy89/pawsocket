import * as path from "node:path";
import { create, fromBinary, toBinary } from "@bufbuild/protobuf";
import {
  CodeGeneratorRequestSchema,
  CodeGeneratorResponseSchema,
  FileDescriptorSetSchema,
  type DescriptorProto,
} from "@bufbuild/protobuf/wkt";
import { MapField, Root, Type, type Message } from "protobufjs";
import * as descriptorModule from "protobufjs/ext/descriptor/index.js";

const { FileDescriptorSet } = descriptorModule as unknown as {
  FileDescriptorSet: Type;
};
const root = path.resolve(import.meta.dir, "..");
const PLUGIN = path.join(root, "node_modules/ts-proto/protoc-gen-ts_proto");

const PROTOS: Record<string, { forceLong: string }> = {
  WAProto: { forceLong: "long" },
  AuthProto: { forceLong: "number" },
};

const OPTIONS = [
  "env=node",
  "esModuleInterop=true",
  "comments=false",
  "annotateFilesWithVersion=false",
  "outputJsonMethods=false",
  "outputPartialMethods=false",
  "useOptionals=all",
  "noDefaultsForOptionals=true",
  "initializeFieldsAsUndefined=false",
  "snakeToCamel=false",
];

const qualifyTypes = (message: DescriptorProto, type: Type) => {
  for (const field of message.field) {
    if (!field.typeName) {
      continue;
    }
    const source = type.fieldsArray.find(({ id }) => id === field.number);
    const resolved = source?.resolve().resolvedType;
    if (source instanceof MapField) {
      const name = field.typeName.split(".").at(-1);
      const entry = message.nestedType.find((nested) => nested.name === name);
      for (const part of entry?.field ?? []) {
        if (part.typeName && resolved) {
          part.typeName = resolved.fullName;
        }
      }
      field.typeName = `${type.fullName}.${name}`;
    } else {
      if (!resolved) {
        throw new Error(`Unknown type ${field.typeName}`);
      }
      field.typeName = resolved.fullName;
    }
  }
  for (const nested of message.nestedType) {
    const nestedType = type.nested?.[nested.name];
    if (nestedType instanceof Type) {
      qualifyTypes(nested, nestedType);
    }
  }
};

const describe = async (protoPath: string) => {
  const schema = new Root();
  await schema.load(protoPath);
  schema.resolveAll();
  const set = (
    schema as Root & {
      toDescriptor(edition: string): Message;
    }
  ).toDescriptor("proto2");
  const { file } = fromBinary(
    FileDescriptorSetSchema,
    FileDescriptorSet.encode(set).finish(),
  );
  for (const item of file) {
    item.syntax = "proto2";
    for (const message of item.messageType) {
      qualifyTypes(
        message,
        schema.lookupType(`${item.package}.${message.name}`),
      );
    }
  }
  return file;
};

const DEPTH_FIELD = "(reader as any).__tsProtoDecodeDepth";
const READER_IMPORT =
  'import { BinaryReader, BinaryWriter } from "@bufbuild/protobuf/wire";';

const replaceOrFail = (code: string, from: string | RegExp, to: string) => {
  const replaced = code.replaceAll(from, to);
  if (replaced === code) {
    throw new Error(`ts-proto no longer writes ${from}`);
  }
  return replaced;
};

const PACKED_LOOP =
  /if \(message\.(\w+) === undefined\) \{\s*message\.\1 = \[\];\s*\}(\s*)const end2 = reader\.uint32\(\) \+ reader\.pos;\s*while \(reader\.pos < end2\) \{\s*message\.\1!\.push\((reader\.\w+\(\))( as any)?\);\s*\}/g;

const optimizePacked = (code: string) => {
  const out = code.replace(
    PACKED_LOOP,
    (_, name: string, indent: string, read: string, cast?: string) =>
      [
        "const end2 = reader.uint32() + reader.pos;",
        `const list: ${cast ? "any" : "number"}[] = [];`,
        `while (reader.pos < end2) list.push(${read});`,
        `message.${name} = message.${name} === undefined ? list : message.${name}.concat(list);`,
      ].join(indent),
  );
  if (/while \(reader\.pos < end2\) \{/.test(out)) {
    throw new Error("ts-proto writes packed fields in another way");
  }
  return out;
};

const optimizeForAot = (code: string) => {
  let out = replaceOrFail(
    code,
    READER_IMPORT,
    'import { BinaryReader } from "../src/utils/proto-reader";\nimport { BinaryWriter } from "../src/utils/proto-writer";',
  );
  out = replaceOrFail(out, `${DEPTH_FIELD} ?? 0`, "decodeDepth");
  out = replaceOrFail(out, DEPTH_FIELD, "decodeDepth");
  out = replaceOrFail(out, "Buffer.from(reader.bytes())", "reader.bytes()");
  out = out.replace(
    /Long\.fromString\((reader\.\w+\(\))\.toString\(\)(?:, true)?\)/g,
    "$1",
  );

  return replaceOrFail(
    optimizePacked(out),
    /^export const protobufPackage/gm,
    "let decodeDepth = 0;\n\nexport const protobufPackage",
  );
};

const generate = async (name: string) => {
  const config = PROTOS[name];
  if (!config) {
    throw new Error(`Unknown proto "${name}"`);
  }
  const files = await describe(path.join(root, name, `${name}.proto`));
  const request = create(CodeGeneratorRequestSchema, {
    fileToGenerate: files.map((file) => file.name),
    parameter: [...OPTIONS, `forceLong=${config.forceLong}`].join(","),
    protoFile: files,
  });
  const plugin = Bun.spawn([process.execPath, PLUGIN], {
    stdin: toBinary(CodeGeneratorRequestSchema, request),
    stdout: "pipe",
    stderr: "inherit",
    timeout: 60_000,
  });
  const output = await new Response(plugin.stdout).bytes();
  if ((await plugin.exited) !== 0) {
    throw new Error(`${name}: ts-proto failed`);
  }
  const response = fromBinary(CodeGeneratorResponseSchema, output);
  const [generated] = response.file;
  if (response.error || !generated || response.file.length !== 1) {
    throw new Error(`${name}: ${response.error || "expected one file"}`);
  }
  const code = generated.content.replace(
    /^(?:\s*(?:\/\/.*|\/\*.*\*\/)\n)+/,
    "",
  );
  await Bun.write(
    path.join(root, name, "index.ts"),
    optimizeForAot(code.trimStart()),
  );
  console.log(`Generated ${name}/index.ts`);
};

const names = process.argv.slice(2);
await Promise.all((names.length ? names : Object.keys(PROTOS)).map(generate));
