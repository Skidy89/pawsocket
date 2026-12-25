import { promisify } from "node:util";
import { unzip } from "node:zlib";
import type Long from "long";
import type * as proto from "../../../WAProto";
import {
  BinaryReader,
  jidEncode,
  LID_SERVER,
  S_WHATSAPP_NET,
} from "../../utils";
import type { LidMapping, LidPnPair } from "./mapping";

const MAX_PAYLOAD_BYTES = 50 * 1024 * 1024;
const MAPPING_TAG = 10;
const PN_TAG = 8;
const ASSIGNED_LID_TAG = 16;
const LATEST_LID_TAG = 24;

const unzipAsync = promisify(unzip);

interface MigratedPair {
  pn: string;
  assigned: string;
  latest: string | undefined;
}

const toLid = (user: Long) => jidEncode(user.toString(), LID_SERVER);

const readMapping = (data: Uint8Array): MigratedPair | undefined => {
  const reader = new BinaryReader(data);
  let pn: Long | undefined;
  let assigned: Long | undefined;
  let latest: Long | undefined;
  while (reader.pos < reader.len) {
    const tag = reader.uint32();
    if (tag === PN_TAG) {
      pn = reader.uint64();
    } else if (tag === ASSIGNED_LID_TAG) {
      assigned = reader.uint64();
    } else if (tag === LATEST_LID_TAG) {
      latest = reader.uint64();
    } else {
      reader.skip(tag & 7, tag >>> 3);
    }
  }
  return pn && assigned
    ? {
        pn: jidEncode(pn.toString(), S_WHATSAPP_NET),
        assigned: toLid(assigned),
        latest: latest && toLid(latest),
      }
    : undefined;
};

const readMappings = (data: Uint8Array) => {
  const reader = new BinaryReader(data);
  const pairs: MigratedPair[] = [];
  while (reader.pos < reader.len) {
    const tag = reader.uint32();
    if (tag === MAPPING_TAG) {
      const pair = readMapping(reader.bytes());
      if (pair) {
        pairs.push(pair);
      }
    } else {
      reader.skip(tag & 7, tag >>> 3);
    }
  }
  return pairs;
};

export const learnMigration = async (
  lidMapping: LidMapping,
  { encodedMappingPayload }: proto.LIDMigrationMappingSyncMessage,
) => {
  if (!encodedMappingPayload?.length) {
    return;
  }
  const data = await unzipAsync(encodedMappingPayload, {
    maxOutputLength: MAX_PAYLOAD_BYTES,
  });
  const migrated = readMappings(data);
  const current = await Promise.all(
    migrated.map(async ({ pn }) => lidMapping.getLid(pn)),
  );
  const pairs: LidPnPair[] = [];
  for (const [index, { pn, assigned, latest }] of migrated.entries()) {
    if (assigned === current[index]) {
      continue;
    }
    pairs.push({ lid: assigned, pn, old: !!latest });
    if (latest) {
      pairs.push({ lid: latest, pn });
    }
  }
  await lidMapping.learnMany(pairs, "migration-sync-latest");
};
