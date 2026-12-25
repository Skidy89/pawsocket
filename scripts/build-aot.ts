import { existsSync } from "node:fs";
import { cp, mkdir, rm } from "node:fs/promises";
import * as path from "node:path";

const root = path.resolve(import.meta.dir, "..");
const outdir = path.resolve(root, process.argv[2] ?? "dist");
const PROTOS = ["WAProto", "AuthProto"];

interface PackageJson {
  exports: Record<string, string | Record<string, string>>;
  files: string[];
  compilerOptions?: Record<string, unknown>;
}

await rm(path.join(outdir, "index.aot.ts"), { force: true });
await rm(path.join(outdir, "aot"), { recursive: true, force: true });

const build = Bun.spawn(
  [
    process.execPath,
    "build",
    "--library",
    "--target=bun",
    "./src/index.ts",
    "--outdir",
    outdir,
  ],
  { cwd: root, stdout: "inherit", stderr: "inherit" },
);
const code = await build.exited;
if (code !== 0) {
  process.exit(code);
}

if (existsSync(path.join(outdir, "index.aot.ts"))) {
  console.log("\nExisting AOT entry found: index.aot.ts");
  process.exit(0);
}

const aot = path.join(outdir, "aot");
await cp(path.join(root, "src"), path.join(aot, "src"), { recursive: true });
for (const name of PROTOS) {
  await mkdir(path.join(aot, name), { recursive: true });
  await cp(path.join(root, name, "index.ts"), path.join(aot, name, "index.ts"));
}

const manifestPath = path.join(outdir, "package.json");
const manifest = (await Bun.file(manifestPath).json()) as PackageJson;
const entry = manifest.exports["."];
if (typeof entry !== "object") {
  throw new Error(`${manifestPath} has no conditions under exports["."]`);
}
manifest.exports["."] = { aot: "./aot/src/index.ts", ...entry };
manifest.files.push("aot");
manifest.compilerOptions = {
  strict: true,
  noUncheckedIndexedAccess: true,
  lib: ["esnext"],
};
await Bun.write(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);

console.log("\nAOT entry: aot/src/index.ts");
