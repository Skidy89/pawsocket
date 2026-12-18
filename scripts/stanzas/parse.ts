import { IncomingParser } from "./incoming";
import type { LoadModule } from "./module";
import { OutgoingParser } from "./outgoing";
import type { Shape } from "./shape";

export { KNOWN_MISSING, type LoadModule } from "./module";

/** what a `WASmaxIn*` module accepts */
export const parseIncoming = (root: string, load: LoadModule): Shape =>
  new IncomingParser(load).parse(root);

/** what a `WASmaxOut*` module builds */
export const parseOutgoing = (root: string, load: LoadModule): Shape =>
  new OutgoingParser(load).parse(root);
