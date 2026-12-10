/**
 * Reads which video codec an MP4 or MOV file uses from its header alone, so the
 * upload box can turn away videos that some setters' browsers can't play
 * (H.265/HEVC, 10-bit H.264, AV1, ...) before a byte is uploaded.
 *
 * MP4 and MOV files are a tree of boxes. The "moov" box holds one "trak" per
 * track; a video track's handler ("hdlr") says "vide", and its sample
 * description ("stsd") names the codec, with H.264's profile in its "avcC" box.
 * Only the moov box is read, which is a few MB at most even when the file is
 * many GB, and it may sit at the start or the end of the file.
 */

/** Reads `length` bytes from `offset`; fewer only at the end of the file. */
export type ReadAt = (offset: number, length: number) => Promise<Uint8Array>;

export type VideoCodec =
  | { ok: true; codec: string; label: string }
  | { ok: false; codec: string | null; label: string; reason: string };

const MAX_MOOV = 64 * 1024 * 1024;
const MAX_TOP_BOXES = 10_000;

const fourcc = (b: Uint8Array, at: number) => String.fromCharCode(b[at], b[at + 1], b[at + 2], b[at + 3]);
const u32 = (b: Uint8Array, at: number) => ((b[at] << 24) >>> 0) + (b[at + 1] << 16) + (b[at + 2] << 8) + b[at + 3];

type Box = { type: string; start: number; end: number };

/** The boxes inside bytes [start, end) of an in-memory buffer. */
function children(b: Uint8Array, start: number, end: number): Box[] {
  const boxes: Box[] = [];
  let at = start;
  while (at + 8 <= end) {
    let size = u32(b, at);
    let header = 8;
    if (size === 1) {
      if (at + 16 > end) break;
      size = u32(b, at + 8) * 2 ** 32 + u32(b, at + 12);
      header = 16;
    } else if (size === 0) {
      size = end - at;
    }
    if (size < header || at + size > end) break;
    boxes.push({ type: fourcc(b, at + 4), start: at + header, end: at + size });
    at += size;
  }
  return boxes;
}

const child = (b: Uint8Array, box: Box, type: string) => children(b, box.start, box.end).find((c) => c.type === type);

/** Finds the moov box at the top level of the file and reads it whole. */
async function readMoov(readAt: ReadAt, fileSize: number): Promise<Uint8Array | null> {
  let at = 0;
  for (let i = 0; i < MAX_TOP_BOXES && at + 8 <= fileSize; i++) {
    const head = await readAt(at, 16);
    if (head.length < 8) return null;
    let size = u32(head, 0);
    let header = 8;
    if (size === 1) {
      if (head.length < 16) return null;
      size = u32(head, 8) * 2 ** 32 + u32(head, 12);
      header = 16;
    } else if (size === 0) {
      size = fileSize - at;
    }
    if (size < header) return null;
    if (fourcc(head, 4) === "moov") {
      if (size > MAX_MOOV) return null;
      const moov = await readAt(at, size);
      return moov.length === size ? moov.subarray(header) : null;
    }
    at += size;
  }
  return null;
}

const H265 = new Set(["hvc1", "hev1", "dvh1", "dvhe"]);
const NAMES: Record<string, string> = {
  av01: "AV1",
  vp08: "VP8",
  vp09: "VP9",
  mp4v: "MPEG-4 Part 2",
  apcn: "ProRes",
  apch: "ProRes",
  apcs: "ProRes",
  apco: "ProRes",
  ap4h: "ProRes",
  encv: "encrypted video",
};

/** H.264 profiles browsers decode: Baseline, Main, Extended, High (all 8-bit 4:2:0). */
const H264_PROFILES: Record<number, string> = { 66: "Baseline", 77: "Main", 88: "Extended", 100: "High" };
const H264_OTHER: Record<number, string> = { 110: "High 10 (10-bit)", 122: "High 4:2:2", 244: "High 4:4:4" };

/** The codec of the first video track's first sample description. */
function videoCodecIn(moov: Uint8Array): VideoCodec {
  for (const trak of children(moov, 0, moov.length).filter((c) => c.type === "trak")) {
    const mdia = child(moov, trak, "mdia");
    const hdlr = mdia && child(moov, mdia, "hdlr");
    if (!mdia || !hdlr || hdlr.end - hdlr.start < 12 || fourcc(moov, hdlr.start + 8) !== "vide") continue;
    const minf = child(moov, mdia, "minf");
    const stbl = minf && child(moov, minf, "stbl");
    const stsd = stbl && child(moov, stbl, "stsd");
    // stsd: version and flags (4), entry count (4), then the first sample entry.
    if (!stsd || stsd.end - stsd.start < 16) continue;
    const entryAt = stsd.start + 8;
    const entry: Box = { type: fourcc(moov, entryAt + 4), start: entryAt + 8, end: Math.min(entryAt + u32(moov, entryAt), stsd.end) };
    const codec = entry.type;

    if (codec === "avc1" || codec === "avc3") {
      // A visual sample entry has 78 bytes of fixed fields before its child boxes.
      const avcC = children(moov, entry.start + 78, entry.end).find((c) => c.type === "avcC");
      const profile = avcC && avcC.end - avcC.start >= 4 ? moov[avcC.start + 1] : null;
      if (profile === null) return { ok: true, codec, label: "H.264" };
      if (H264_PROFILES[profile]) return { ok: true, codec, label: `H.264 ${H264_PROFILES[profile]}` };
      const name = H264_OTHER[profile] ?? `profile ${profile}`;
      return { ok: false, codec, label: `H.264 ${name}`, reason: `It's H.264 ${name}, which browsers don't play. Convert it to 8-bit H.264.` };
    }
    if (H265.has(codec)) {
      return { ok: false, codec, label: "H.265/HEVC", reason: "It's H.265/HEVC, which some setters' browsers can't play. Convert it to H.264 first." };
    }
    const label = NAMES[codec] ?? `"${codec}"`;
    return { ok: false, codec, label, reason: `It's ${label}, not H.264. Convert it to H.264 first.` };
  }
  return { ok: false, codec: null, label: "no video", reason: "There's no video track in it." };
}

/** Reads a video file's codec from its header. Never throws. */
export async function readVideoCodec(readAt: ReadAt, fileSize: number): Promise<VideoCodec> {
  try {
    const moov = await readMoov(readAt, fileSize);
    if (!moov) return { ok: false, codec: null, label: "unreadable", reason: "It isn't an MP4 or MOV file this page can read." };
    return videoCodecIn(moov);
  } catch {
    return { ok: false, codec: null, label: "unreadable", reason: "Couldn't read the file." };
  }
}

/** readAt for a File or Blob picked in the browser. */
export function blobReader(blob: Blob): ReadAt {
  return async (offset, length) => new Uint8Array(await blob.slice(offset, offset + length).arrayBuffer());
}
