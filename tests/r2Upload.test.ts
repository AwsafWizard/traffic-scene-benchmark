import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { completeUpload, PART_SIZE, partCount, r2UploadConfigured, startUpload, uploadKey } from "../src/server/r2Upload";

describe("uploadKey", () => {
  it("puts the file in the folder, tidying slashes and spaces", () => {
    expect(uploadKey(" /mirpur/ day/ ", "VID 1.MP4")).toEqual({ key: "mirpur/day/VID 1.MP4" });
    expect(uploadKey("", "clip.mov")).toEqual({ key: "clip.mov" });
  });
  it("keeps only the file's own name", () => {
    expect(uploadKey("a", "C:\\Users\\x\\clip.mp4")).toEqual({ key: "a/clip.mp4" });
  });
  it("refuses other kinds of file and odd names", () => {
    expect(uploadKey("", "clip.mkv")).toHaveProperty("error");
    expect(uploadKey("", "clip")).toHaveProperty("error");
    expect(uploadKey("", ".hidden.mp4")).toHaveProperty("error");
    expect(uploadKey("../up", "clip.mp4")).toHaveProperty("error");
    expect(uploadKey("a\u0000b", "clip.mp4")).toHaveProperty("error");
  });
});

describe("partCount", () => {
  it("splits into equal parts with a shorter last one", () => {
    expect(partCount(1)).toBe(1);
    expect(partCount(PART_SIZE)).toBe(1);
    expect(partCount(PART_SIZE + 1)).toBe(2);
  });
});

describe("multipart uploads", () => {
  const calls: { method: string; url: URL; body: string }[] = [];
  let answers: Record<string, () => Response>;

  beforeEach(() => {
    vi.stubEnv("R2_ACCOUNT_ID", "acct123");
    vi.stubEnv("R2_ACCESS_KEY_ID", "READ");
    vi.stubEnv("R2_SECRET_ACCESS_KEY", "read-secret");
    vi.stubEnv("R2_BUCKET", "dhakavqa-videos");
    vi.stubEnv("R2_UPLOAD_ACCESS_KEY_ID", "WRITE");
    vi.stubEnv("R2_UPLOAD_SECRET_ACCESS_KEY", "write-secret");
    calls.length = 0;
    vi.stubGlobal("fetch", async (request: Request) => {
      const url = new URL(request.url);
      calls.push({ method: request.method, url, body: await request.text() });
      const answer = answers[request.method];
      return answer ? answer() : new Response(null, { status: 500 });
    });
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("is off without the upload token", () => {
    expect(r2UploadConfigured()).toBe(true);
    vi.stubEnv("R2_UPLOAD_SECRET_ACCESS_KEY", "");
    expect(r2UploadConfigured()).toBe(false);
  });

  it("starts an upload and signs one PUT link per part with the upload token", async () => {
    answers = {
      HEAD: () => new Response(null, { status: 404 }),
      POST: () => new Response("<InitiateMultipartUploadResult><UploadId>up-1</UploadId></InitiateMultipartUploadResult>"),
    };
    const { uploadId, partSize, urls } = await startUpload("r2/dhakavqa-videos", "mirpur/VID 1.mp4", PART_SIZE * 2 + 5);
    expect(uploadId).toBe("up-1");
    expect(partSize).toBe(PART_SIZE);
    expect(urls).toHaveLength(3);
    const third = new URL(urls[2]);
    expect(third.pathname).toBe("/dhakavqa-videos/mirpur/VID%201.mp4");
    expect(third.searchParams.get("partNumber")).toBe("3");
    expect(third.searchParams.get("uploadId")).toBe("up-1");
    expect(third.searchParams.get("X-Amz-Credential")).toMatch(/^WRITE\//);
    expect(calls.map((c) => c.method)).toEqual(["HEAD", "POST"]);
    expect(calls[1].url.searchParams.has("uploads")).toBe(true);
  });

  it("won't overwrite a video already in the bucket", async () => {
    answers = { HEAD: () => new Response(null, { status: 200, headers: { "content-length": "10" } }) };
    await expect(startUpload("r2/dhakavqa-videos", "a.mp4", 10)).rejects.toThrow(/already in the bucket/);
    expect(calls.map((c) => c.method)).toEqual(["HEAD"]);
  });

  it("finishes with the parts' ETags in order and returns the size", async () => {
    answers = {
      POST: () => new Response("<CompleteMultipartUploadResult><Key>a.mp4</Key></CompleteMultipartUploadResult>"),
      HEAD: () => new Response(null, { status: 200, headers: { "content-length": "1234" } }),
    };
    expect(await completeUpload("r2/dhakavqa-videos", "a.mp4", "up-1", ['"e1"', '"e2"'])).toBe(1234);
    expect(calls[0].url.searchParams.get("uploadId")).toBe("up-1");
    expect(calls[0].body).toBe(
      "<CompleteMultipartUpload><Part><PartNumber>1</PartNumber><ETag>&#34;e1&#34;</ETag></Part><Part><PartNumber>2</PartNumber><ETag>&#34;e2&#34;</ETag></Part></CompleteMultipartUpload>",
    );
  });

  it("reports an error R2 sends with a 200", async () => {
    answers = { POST: () => new Response("<Error><Code>InvalidPart</Code><Message>One or more parts could not be found.</Message></Error>") };
    await expect(completeUpload("r2/dhakavqa-videos", "a.mp4", "up-1", ['"e1"'])).rejects.toThrow("One or more parts could not be found.");
  });
});
