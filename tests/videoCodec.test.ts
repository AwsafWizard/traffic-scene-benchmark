import { describe, expect, it } from "vitest";
import { readVideoCodec, type ReadAt } from "../src/app/admin/videos/videoCodec";

// Builds MP4 boxes: a 4-byte size, a 4-byte type, then the payload.
function box(type: string, ...payload: Uint8Array[]): Uint8Array {
  const length = 8 + payload.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(length);
  new DataView(out.buffer).setUint32(0, length);
  out.set(new TextEncoder().encode(type), 4);
  let at = 8;
  for (const p of payload) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
const bytes = (...values: number[]) => new Uint8Array(values);
const zeros = (n: number) => new Uint8Array(n);
const fourcc = (s: string) => new TextEncoder().encode(s);

const hdlr = (handler: string) => box("hdlr", zeros(8), fourcc(handler), zeros(12));
/** A track whose first sample entry is `codec`, with `extra` child boxes after the 78 fixed bytes. */
function trak(handler: string, codec: string, ...extra: Uint8Array[]) {
  const entry = box(codec, zeros(78), ...extra);
  const stsd = box("stsd", zeros(4), bytes(0, 0, 0, 1), entry);
  return box("trak", box("tkhd", zeros(84)), box("mdia", box("mdhd", zeros(24)), hdlr(handler), box("minf", box("stbl", stsd))));
}
const avcC = (profile: number) => box("avcC", bytes(1, profile, 0, 40, 0xff));
const ftyp = box("ftyp", fourcc("isom"), zeros(4));
const mdat = box("mdat", zeros(4096));

function concat(...parts: Uint8Array[]) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

async function codecOf(file: Uint8Array) {
  const reads: number[] = [];
  const readAt: ReadAt = async (offset, length) => {
    reads.push(length);
    return file.slice(offset, offset + length);
  };
  return { result: await readVideoCodec(readAt, file.length), reads };
}

describe("readVideoCodec", () => {
  it("takes 8-bit H.264 and names its profile", async () => {
    const file = concat(ftyp, box("moov", trak("soun", "mp4a"), trak("vide", "avc1", avcC(100))), mdat);
    expect((await codecOf(file)).result).toEqual({ ok: true, codec: "avc1", label: "H.264 High" });
  });

  it("finds the header at the end of the file without reading the video data", async () => {
    const file = concat(ftyp, mdat, box("moov", trak("vide", "avc1", avcC(77))));
    const { result, reads } = await codecOf(file);
    expect(result).toEqual({ ok: true, codec: "avc1", label: "H.264 Main" });
    expect(Math.max(...reads)).toBeLessThan(mdat.length);
  });

  it("turns away H.265 in either sample entry", async () => {
    for (const codec of ["hvc1", "hev1"]) {
      const { result } = await codecOf(concat(ftyp, box("moov", trak("vide", codec)), mdat));
      expect(result).toMatchObject({ ok: false, codec, label: "H.265/HEVC" });
    }
  });

  it("turns away 10-bit H.264, which browsers don't decode", async () => {
    const { result } = await codecOf(concat(ftyp, box("moov", trak("vide", "avc1", avcC(110)))));
    expect(result).toMatchObject({ ok: false, label: "H.264 High 10 (10-bit)" });
  });

  it("turns away other codecs by name", async () => {
    const { result } = await codecOf(concat(ftyp, box("moov", trak("vide", "av01"))));
    expect(result).toMatchObject({ ok: false, codec: "av01", label: "AV1" });
  });

  it("reads a 64-bit box size", async () => {
    // An mdat with size 1 and its real size in the next 8 bytes.
    const big = new Uint8Array(16 + 100);
    new DataView(big.buffer).setUint32(0, 1);
    big.set(fourcc("mdat"), 4);
    new DataView(big.buffer).setUint32(12, big.length);
    const file = concat(ftyp, big, box("moov", trak("vide", "avc3", avcC(66))));
    expect((await codecOf(file)).result).toEqual({ ok: true, codec: "avc3", label: "H.264 Baseline" });
  });

  it("says so when there's no video track or no MP4 at all", async () => {
    expect((await codecOf(concat(ftyp, box("moov", trak("soun", "mp4a"))))).result).toMatchObject({ ok: false, label: "no video" });
    expect((await codecOf(new TextEncoder().encode("not a video at all"))).result).toMatchObject({ ok: false, label: "unreadable" });
    expect((await codecOf(concat(ftyp, mdat))).result).toMatchObject({ ok: false, label: "unreadable" });
  });
});
