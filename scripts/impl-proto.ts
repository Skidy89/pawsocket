import { existsSync } from "node:fs";
import * as fs from "node:fs/promises";
import * as path from "node:path";

const root = path.resolve(import.meta.dir, "..");
/** each is a folder holding `<name>.proto`; pass names as arguments to generate only those */
const PROTOS = ["WAProto", "AuthProto"];

const run = async (bin: string, args: string[]): Promise<void> => {
  const proc = Bun.spawn([process.execPath, "run", bin, ...args], {
    cwd: root,
    stdout: "inherit",
    stderr: "inherit",
  });

  const code = await proc.exited;

  if (code !== 0) {
    throw new Error(`${bin} exited with code ${code}`);
  }
};

const generate = async (name: string): Promise<void> => {
  const protoDir = path.join(root, name);
  const protoFile = path.join(protoDir, `${name}.proto`);
  const outJs = path.join(protoDir, "index.js");
  const outDts = path.join(protoDir, "index.d.ts");

  if (!existsSync(protoFile)) {
    throw new Error(`Missing ${protoFile}`);
  }

  await run("pbjs", [
    "-t",
    "static-module",
    "-w",
    "es6",
    ...(name === "WAProto" ? [] : ["-r", name]),
    "--no-bundle",
    "--no-delimited",
    "--no-verify",
    "-o",
    outJs,
    protoFile,
  ]);

  const source = await fs.readFile(outJs, "utf8");
  const importPattern =
    /^(import \$protobuf from "protobufjs\/minimal(?:\.js)?";)$/m;

  if (!importPattern.test(source)) {
    console.warn("protobufjs import not found, skipping Long setup");
  } else if (!source.includes("$protobuf.util.Long = Long")) {
    await fs.writeFile(
      outJs,
      source.replace(
        importPattern,
        `import Long from "long";\n$1\n\n$protobuf.util.Long = Long;\n$protobuf.configure();`,
      ),
    );
  }

  await run("pbts", ["-o", outDts, outJs]);

  console.log(
    `Generated ${path.relative(root, outJs)} and ${path.relative(root, outDts)}`,
  );
};

const main = async (): Promise<void> => {
  const names = process.argv.slice(2);
  for (const name of names.length ? names : PROTOS) await generate(name);
};

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
