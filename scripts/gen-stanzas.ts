/**
 * Writes the stanza types from a checkout of https://github.com/vinikjkkj/wa-diff:
 *
 *   bun run stanzas:gen <path to wa-diff>
 *
 * To type another stanza, add the module that parses or builds it to a list below.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import * as path from "node:path";
import { emitStanzas } from "./stanzas/emit";
import { parseIncoming, parseOutgoing } from "./stanzas/parse";
import { mergeAny, type Shape } from "./stanzas/shape";

/**
 * Type name → `WASmaxIn*` module. When several modules read the same stanza,
 * list them all: they become one type with every variant's attributes.
 */
const INCOMING: Record<string, string | string[]> = {
  SuccessStanza: "LoginSuccessRequest",
  FailureStanza: "LoginFailureRequest",
  PairDeviceStanza: "MdSetToCompanionRequest",
  PairSuccessStanza: "MdSetRegRequest",
  EdgeRoutingStanza: "EdgeEdgeRoutingRequest",
  StreamErrorStanza: [
    "StreamErrorCodeRequest",
    "StreamErrorConflictRequest",
    "StreamErrorAckKickRequest",
    "StreamErrorBadMacRequest",
    "StreamErrorPingKickRequest",
    "StreamErrorXMLNotWellFormedRequest",
  ],
  ServerPingStanza: "PingsServerPingRequest",
  MessageStanza: ["MessageDeliverRegularRequest", "MessageDeliverPeerRequest"],
  ReceiptStanza: ["ReceiptDeliverRequest", "ReceiptDeliverPeerRequest"],
  // one per `type`; `w:gp2` is left out because only some group changes have a parser
  EncryptNotification: [
    "PreKeysNotificationLowCountRequest",
    "PreKeysNotificationDigestRequest",
    "PreKeysNotificationContactIDChangedRequest",
  ],
  AccountSyncNotification: "AccountSyncNotificationRequest",
  DevicesNotification: "UsyncNotificationRequest",
  ServerSyncNotification: "SyncdNewPatchRequest",
  LinkCodeNotification: [
    "MdPrimaryHelloNotifyCompanionRequest",
    "MdRefreshCodeNotifyCompanionRequest",
  ],
};

/** type name → `WASmaxOut*` module for the request, `WASmaxIn*` module for the reply */
const QUERIES = {
  SetPreKeys: ["PreKeysSetRequest", "PreKeysSetResponseSuccess"],
  PassiveActive: [
    "PassiveModeActiveIQRequest",
    "PassiveModeActiveIQResponseSuccess",
  ],
  PassivePassive: [
    "PassiveModePassiveIQRequest",
    "PassiveModePassiveIQResponseSuccess",
  ],
} satisfies Record<string, [request: string, reply: string]>;

/** type name → `WASmaxOut*` module */
const OUTGOING = {
  UnifiedSessionStanza: "UnifiedSessionShareRequest",
};

const OUTPUT = path.resolve(
  import.meta.dir,
  "../src/utils/WABinary/stanzas.generated.ts",
);

const main = ([waDiff, output = OUTPUT]: string[]) => {
  if (!waDiff) {
    throw new Error("Usage: bun run stanzas:gen <path to wa-diff>");
  }
  const files = path.join(waDiff, "files");
  const bundles = path.join(waDiff, "bundles.json");
  if (!existsSync(files) || !existsSync(bundles)) {
    throw new Error(`No wa-diff files in ${waDiff}`);
  }

  const load = (name: string) => {
    const file = path.join(files, `${name}.js`);
    return existsSync(file) ? readFileSync(file, "utf8") : undefined;
  };
  const incoming = (name: string) => parseIncoming(`WASmaxIn${name}`, load);
  const outgoing = (name: string) => parseOutgoing(`WASmaxOut${name}`, load);
  const { waVersion, revision } = JSON.parse(readFileSync(bundles, "utf8"));

  const text = emitStanzas({
    version: `${waVersion} (revision ${revision})`,
    incoming: Object.entries(INCOMING).map(
      ([name, modules]): [string, Shape] => [
        name,
        mergeAny([modules].flat().map(incoming)),
      ],
    ),
    queries: Object.entries(QUERIES).map(
      ([name, [request, reply]]): [string, Shape, Shape] => [
        name,
        outgoing(request),
        incoming(reply),
      ],
    ),
    outgoing: Object.entries(OUTGOING).map(
      ([name, module]): [string, Shape] => [name, outgoing(module)],
    ),
  });
  writeFileSync(output, text);
  console.log(`Generated ${path.relative(process.cwd(), output)}`);
};

try {
  main(process.argv.slice(2));
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
