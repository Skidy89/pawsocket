import { describe, expect, test } from "bun:test";
import { getAudioSeconds, parseAudioSeconds } from "../../src/utils/audio";

const u16 = (value: number) => {
  const out = Buffer.alloc(2);
  out.writeUInt16LE(value);
  return out;
};
const u32 = (value: number) => {
  const out = Buffer.alloc(4);
  out.writeUInt32LE(value);
  return out;
};
const be32 = (value: number) => u32(value).reverse();
const be64 = (value: bigint) => {
  const out = Buffer.alloc(8);
  out.writeBigUInt64BE(value);
  return out;
};

const page = (granule: bigint, body: Buffer, serial = 1) => {
  const header = Buffer.alloc(27);
  header.write("OggS");
  header.writeBigInt64LE(granule, 6);
  header.writeUInt32LE(serial, 14);
  header[26] = 1;
  return Buffer.concat([header, Buffer.from([body.length]), body]);
};
const opusHead = Buffer.concat([
  Buffer.from("OpusHead\x01\x01"),
  u16(312),
  u32(48_000),
  Buffer.alloc(3),
]);

const wav = (claimed: number, bytes: number) =>
  Buffer.concat([
    Buffer.from("RIFF\0\0\0\0WAVE"),
    Buffer.from("LIST"),
    u32(3),
    Buffer.from("abc\0"), // odd chunks are padded
    Buffer.from("fmt "),
    u32(16),
    u16(1),
    u16(1),
    u32(8000),
    u32(16_000),
    u16(2),
    u16(16),
    Buffer.from("data"),
    u32(claimed),
    Buffer.alloc(bytes),
  ]);

const box = (type: string, ...content: Buffer[]) => {
  const body = Buffer.concat(content);
  return Buffer.concat([be32(body.length + 8), Buffer.from(type), body]);
};
const mp4 = (mvhd: Buffer) =>
  Buffer.concat([
    box("ftyp", Buffer.from("M4A ")),
    box("mdat", Buffer.alloc(50)),
    box("moov", box("mvhd", mvhd)),
  ]);

// MPEG 1 layer III, 44100 Hz, stereo
const mp3Frame = (kbpsIndex: number, kbps: number, tag = "") => {
  const frame = Buffer.alloc(Math.floor((144 * kbps * 1000) / 44_100));
  frame.set([0xff, 0xfb, kbpsIndex << 4, 0]);
  frame.write(tag, 36);
  return frame;
};
const FRAME_SECONDS = 1152 / 44_100;

describe("parseAudioSeconds", () => {
  test("opus, without its pre-skip", () => {
    const audio = Buffer.concat([
      page(0n, opusHead),
      page(96_312n, Buffer.alloc(20)),
      page(-1n, Buffer.alloc(20)),
      page(999_999n, Buffer.alloc(20), 2),
    ]);
    expect(parseAudioSeconds(audio)).toBe(2);
  });

  test("wav, also one that claims more than it has", () => {
    expect(parseAudioSeconds(wav(32_000, 32_000))).toBe(2);
    expect(parseAudioSeconds(wav(0xffffffff, 16_000))).toBe(1);
  });

  test("mp4, with both versions of its header", () => {
    const v0 = [Buffer.alloc(12), be32(1000), be32(2500)];
    expect(parseAudioSeconds(mp4(Buffer.concat(v0)))).toBe(2.5);
    const v1 = [Buffer.from([1]), Buffer.alloc(19), be32(1000), be64(3500n)];
    expect(parseAudioSeconds(mp4(Buffer.concat(v1)))).toBe(3.5);
  });

  test("mp4 of unknown duration", () => {
    for (const duration of [0, 0xffffffff]) {
      const mvhd = [Buffer.alloc(12), be32(1000), be32(duration)];
      expect(parseAudioSeconds(mp4(Buffer.concat(mvhd)))).toBeUndefined();
    }
  });

  test("mp3 with tags, an info frame, a variable bitrate and junk", () => {
    const audio = Buffer.concat([
      Buffer.from("ID3\x04\0\0\0\0\x01\x02"), // 130 bytes
      Buffer.alloc(130, 0xff),
      mp3Frame(9, 128, "Xing"),
      mp3Frame(9, 128),
      mp3Frame(5, 64),
      mp3Frame(14, 320),
      Buffer.from("junk"),
      mp3Frame(9, 128),
      mp3Frame(9, 128),
      mp3Frame(9, 128),
      Buffer.from("TAG".padEnd(128)),
    ]);
    expect(parseAudioSeconds(audio)).toBeCloseTo(6 * FRAME_SECONDS, 6);
  });

  test("never throws on files that are cut off", () => {
    const files = [
      Buffer.concat([page(0n, opusHead), page(96_312n, Buffer.alloc(20))]),
      wav(50, 50),
      mp4(Buffer.concat([Buffer.alloc(12), be32(1000), be32(2500)])),
      mp4(
        Buffer.concat([Buffer.from([1]), Buffer.alloc(19), be32(1), be64(1n)]),
      ),
      Buffer.concat([mp3Frame(1, 32), mp3Frame(1, 32), mp3Frame(1, 32)]),
    ];
    for (const file of files) {
      for (let length = 0; length <= file.length; length++) {
        expect(() => parseAudioSeconds(file.subarray(0, length))).not.toThrow();
      }
    }
  });
});

test("getAudioSeconds gives undefined for what isn't audio", async () => {
  expect(await getAudioSeconds(Buffer.from("not audio"))).toBeUndefined();
  expect(await getAudioSeconds(new Uint8Array())).toBeUndefined();
});
