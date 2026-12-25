import { existsSync, readFileSync } from "node:fs";
import * as path from "node:path";

/** reads a module from the fixtures, or from `extra` when it has that name */
export const loadFixture =
  (extra: Record<string, string> = {}) =>
  (name: string): string | undefined => {
    if (extra[name] !== undefined) {
      return extra[name];
    }
    const file = path.join(import.meta.dir, "fixtures", `${name}.js`);
    return existsSync(file) ? readFileSync(file, "utf8") : undefined;
  };
