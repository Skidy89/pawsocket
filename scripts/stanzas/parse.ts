import { IncomingParser } from "./incoming";
import type { LoadModule } from "./module";
import type { Shape } from "./shape";

export { KNOWN_MISSING, type LoadModule } from "./module";

/** what a `WASmaxIn*` module accepts */
export const parseIncoming = (root: string, load: LoadModule): Shape =>
  new IncomingParser(load).parse(root);
