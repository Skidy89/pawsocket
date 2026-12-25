import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { asBuffer } from "./WABinary";

const FFPROBE_TIMEOUT_MS = 10_000;
const OPUS_RATE = 48_000;
const OGG_HEADER_BYTES = 27;
const MP3_HEADER_BYTES = 4;
const MP3_SEARCH_BYTES = 4096;
const MP3_MIN_FRAMES = 3;

const hasAscii = (data: Buffer, text: string, at: number) =>
  data.toString("latin1", at, at + text.length) === text;

const positive = (seconds: number) =>
  Number.isFinite(seconds) && seconds > 0 ? seconds : undefined;

const lastGranule = (data: Buffer, serial: number) => {
  let page = data.lastIndexOf("OggS");
  while (page >= 0) {
    if (
      page + OGG_HEADER_BYTES <= data.length &&
      data[page + 4] === 0 &&
      data.readUInt32LE(page + 14) === serial
    ) {
      const granule = data.readBigInt64LE(page + 6);
      if (granule >= 0n) {
        return Number(granule);
      }
    }
    if (page === 0) {
      break;
    }
    page = data.lastIndexOf("OggS", page - 1);
  }
  return undefined;
};

const oggSeconds = (data: Buffer) => {
  if (data.length < OGG_HEADER_BYTES) {
    return undefined;
  }
  const head = OGG_HEADER_BYTES + data.readUInt8(26);
  if (head + 16 > data.length) {
    return undefined;
  }
  const granule = lastGranule(data, data.readUInt32LE(14));
  if (granule === undefined) {
    return undefined;
  }
  if (hasAscii(data, "OpusHead", head)) {
    return positive((granule - data.readUInt16LE(head + 10)) / OPUS_RATE);
  }
  if (hasAscii(data, "\x01vorbis", head)) {
    return positive(granule / data.readUInt32LE(head + 12));
  }
  return undefined;
};

const wavSeconds = (data: Buffer) => {
  let byteRate = 0;
  for (let at = 12; at + 8 <= data.length;) {
    const size = data.readUInt32LE(at + 4);
    const body = at + 8;
    if (hasAscii(data, "fmt ", at) && body + 12 <= data.length) {
      byteRate = data.readUInt32LE(body + 8);
    } else if (hasAscii(data, "data", at)) {
      return positive(Math.min(size, data.length - body) / byteRate);
    }
    at = body + size + (size % 2);
  }
  return undefined;
};

const readBoxes = (data: Buffer, type: string) => {
  const found: { type: Buffer; body: Buffer }[] = [];
  for (let at = 0; at + 8 <= data.length;) {
    let size = data.readUInt32BE(at);
    let header = 8;
    if (size === 1) {
      if (at + 16 > data.length) {
        return found;
      }
      size = Number(data.readBigUInt64BE(at + 8));
      header = 16;
    } else if (size === 0) {
      size = data.length - at;
    }
    if (size < header) {
      return found;
    }
    if (hasAscii(data, type, at + 4)) {
      found.push({
        type: data.subarray(at + 4, at + 8),
        body: data.subarray(at + header, at + size),
      });
    }
    at += size;
  }
  return found;
};

const findBox = (data: Buffer, type: string) => readBoxes(data, type)[0]?.body;

const mp4Seconds = (data: Buffer) => {
  const moov = findBox(data, "moov");
  const mvhd = moov && findBox(moov, "mvhd");
  if (!mvhd?.length) {
    return undefined;
  }
  if (mvhd[0] === 1) {
    if (mvhd.length < 32) {
      return undefined;
    }
    const duration = mvhd.readBigUInt64BE(24);
    if (duration === 0xffffffffffffffffn) {
      return undefined;
    }
    return positive(Number(duration) / mvhd.readUInt32BE(20));
  }
  if (mvhd.length < 20) {
    return undefined;
  }
  const duration = mvhd.readUInt32BE(16);
  if (duration === 0xffffffff) {
    return undefined;
  }
  return positive(duration / mvhd.readUInt32BE(12));
};

/**
 * An MP4 without its edit lists, which ffmpeg writes by default and WhatsApp
 * Web doesn't accept in the sound of a sticker. They are marked as free space,
 * so nothing moves; what they trimmed, usually some milliseconds, is heard.
 */
export const withoutEditLists = (mp4: Uint8Array): Buffer => {
  const data = Buffer.from(mp4);
  for (const moov of readBoxes(data, "moov")) {
    for (const track of readBoxes(moov.body, "trak")) {
      for (const { type } of readBoxes(track.body, "edts")) {
        type.write("free");
      }
    }
  }
  return data;
};

const MP3_RATES = [44_100, 48_000, 32_000];
const MPEG1_KBPS = [
  0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320,
];
const MPEG2_KBPS = [
  0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160,
];

interface Mp3Frame {
  bytes: number;
  seconds: number;
  infoAt: number;
}

const mp3Frame = (data: Buffer, at: number): Mp3Frame | undefined => {
  if (at + MP3_HEADER_BYTES > data.length) {
    return undefined;
  }
  const header = data.readUInt32BE(at);
  if (header >>> 21 !== 0x7ff) {
    return undefined;
  }
  const version = (header >>> 19) & 3; // 0: MPEG 2.5, 2: MPEG 2, 3: MPEG 1
  const layer = (header >>> 17) & 3; // 1: layer III
  if (version === 1 || layer !== 1) {
    return undefined;
  }

  const isMpeg1 = version === 3;
  const kbps = (isMpeg1 ? MPEG1_KBPS : MPEG2_KBPS)[(header >>> 12) & 15];
  const baseRate = MP3_RATES[(header >>> 10) & 3];
  if (!kbps || !baseRate) {
    return undefined;
  }

  const rate = baseRate / (isMpeg1 ? 1 : version === 2 ? 2 : 4);
  const samples = isMpeg1 ? 1152 : 576;
  const padding = (header >>> 9) & 1;
  const isMono = ((header >>> 6) & 3) === 3;
  const sideInfo = isMpeg1 ? (isMono ? 17 : 32) : isMono ? 9 : 17;
  return {
    bytes: Math.floor(((samples / 8) * kbps * 1000) / rate) + padding,
    seconds: samples / rate,
    infoAt: MP3_HEADER_BYTES + sideInfo,
  };
};

const findMp3Frames = (data: Buffer, from: number, end: number) => {
  let start = data.indexOf(0xff, from);
  while (start >= 0 && start < end) {
    let at = start;
    let count = 0;
    while (count < MP3_MIN_FRAMES) {
      const frame = mp3Frame(data, at);
      if (!frame) {
        break;
      }
      at += frame.bytes;
      count++;
    }
    if (count === MP3_MIN_FRAMES) {
      return start;
    }
    start = data.indexOf(0xff, start + 1);
  }
  return undefined;
};

const id3Bytes = (data: Buffer) => {
  if (data.length < 10 || !hasAscii(data, "ID3", 0)) {
    return 0;
  }
  let size = 0;
  for (const byte of data.subarray(6, 10)) {
    size = size * 128 + (byte & 0x7f);
  }
  const hasFooter = (data.readUInt8(5) & 0x10) !== 0;
  return 10 + size + (hasFooter ? 10 : 0);
};

const mp3Seconds = (data: Buffer) => {
  const audio = id3Bytes(data);
  let at = findMp3Frames(data, audio, audio + MP3_SEARCH_BYTES);
  if (at === undefined) {
    return undefined;
  }

  const first = mp3Frame(data, at);
  if (
    first &&
    (hasAscii(data, "Xing", at + first.infoAt) ||
      hasAscii(data, "Info", at + first.infoAt) ||
      hasAscii(data, "VBRI", at + MP3_HEADER_BYTES + 32))
  ) {
    at += first.bytes;
  }

  let seconds = 0;
  while (at !== undefined) {
    const frame = mp3Frame(data, at);
    if (frame) {
      seconds += frame.seconds;
      at += frame.bytes;
    } else {
      at = findMp3Frames(data, at, data.length);
    }
  }
  return positive(seconds);
};

export const parseAudioSeconds = (audio: Uint8Array): number | undefined => {
  const data = asBuffer(audio);
  if (hasAscii(data, "OggS", 0)) {
    return oggSeconds(data);
  }
  if (hasAscii(data, "RIFF", 0) && hasAscii(data, "WAVE", 8)) {
    return wavSeconds(data);
  }
  if (hasAscii(data, "ftyp", 4)) {
    return mp4Seconds(data);
  }
  return mp3Seconds(data);
};

export const probeAudioSeconds = async (
  audio: Uint8Array,
): Promise<number | undefined> => {
  const ffprobe = Bun.which("ffprobe");
  if (!ffprobe) {
    return undefined;
  }
  let folder: string | undefined;
  try {
    folder = await mkdtemp(path.join(tmpdir(), "pawsocket-"));
    const file = path.join(folder, "audio");
    await writeFile(file, audio);
    const ffprobeProcess = Bun.spawn(
      [
        ffprobe,
        "-v",
        "error",
        "-protocol_whitelist",
        "file",
        "-show_entries",
        "format=duration",
        "-of",
        "default=noprint_wrappers=1:nokey=1",
        file,
      ],
      {
        stdin: "ignore",
        stdout: "pipe",
        stderr: "ignore",
        timeout: FFPROBE_TIMEOUT_MS,
        windowsHide: true,
      },
    );
    const output = await new Response(ffprobeProcess.stdout).text();
    if ((await ffprobeProcess.exited) !== 0) {
      return undefined;
    }
    return positive(Number.parseFloat(output));
  } catch {
    return undefined;
  } finally {
    if (folder) {
      await rm(folder, { recursive: true, force: true }).catch(() => undefined);
    }
  }
};

export const getAudioSeconds = async (
  audio: Uint8Array,
): Promise<number | undefined> =>
  parseAudioSeconds(audio) ?? (await probeAudioSeconds(audio));
