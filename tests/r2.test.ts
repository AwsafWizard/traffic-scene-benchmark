import { AwsClient } from "aws4fetch";
import { afterEach, describe, expect, it, vi } from "vitest";
import { encodeKey, isR2Repo, parseListing, presign, r2VideoLink } from "../src/server/r2";
import { r2ImageLink, r2PutLinks, thumbKey } from "../src/server/r2Images";

describe("parseListing", () => {
  it("reads keys, sizes and the next page's token", () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
      <ListBucketResult><Name>dhakavqa-videos</Name><IsTruncated>true</IsTruncated>
        <Contents><Key>mirpur/day/VID_0412.mp4</Key><Size>734003200</Size><ETag>"x"</ETag></Contents>
        <Contents><Key>Tom &amp; Jerry&apos;s/clip (1).mp4</Key><Size>12</Size></Contents>
        <NextContinuationToken>abc&amp;def</NextContinuationToken>
      </ListBucketResult>`;
    expect(parseListing(xml)).toEqual({
      objects: [
        { key: "mirpur/day/VID_0412.mp4", size: 734003200 },
        { key: "Tom & Jerry's/clip (1).mp4", size: 12 },
      ],
      next: "abc&def",
    });
  });
  it("stops on the last page", () => {
    expect(parseListing("<ListBucketResult><IsTruncated>false</IsTruncated></ListBucketResult>")).toEqual({ objects: [], next: null });
  });
});

describe("encodeKey", () => {
  it("keeps folders and encodes everything S3 signatures encode", () => {
    expect(encodeKey("mirpur/day/VID 0412+(1)!.mp4")).toBe("mirpur/day/VID%200412%2B%281%29%21.mp4");
  });
});

describe("isR2Repo", () => {
  it("tells bucket repos from Hugging Face ones", () => {
    expect(isR2Repo("r2/dhakavqa-videos")).toBe(true);
    expect(isR2Repo("azmain/dhakadrive-videos")).toBe(false);
  });
});

describe("r2VideoLink", () => {
  afterEach(() => vi.unstubAllEnvs());
  it("signs an hour-long GET link on the account endpoint", async () => {
    vi.stubEnv("R2_ACCOUNT_ID", "acct123");
    vi.stubEnv("R2_ACCESS_KEY_ID", "AKID");
    vi.stubEnv("R2_SECRET_ACCESS_KEY", "secret");
    vi.stubEnv("R2_BUCKET", "dhakavqa-videos");
    const { url, expiresAt } = await r2VideoLink("r2/dhakavqa-videos", "mirpur/VID 1.mp4");
    const link = new URL(url);
    expect(link.origin).toBe("https://acct123.r2.cloudflarestorage.com");
    expect(link.pathname).toBe("/dhakavqa-videos/mirpur/VID%201.mp4");
    expect(link.searchParams.get("X-Amz-Expires")).toBe("3600");
    expect(link.searchParams.get("X-Amz-Credential")).toMatch(/^AKID\/\d{8}\/auto\/s3\/aws4_request$/);
    expect(link.searchParams.get("X-Amz-Signature")).toMatch(/^[0-9a-f]{64}$/);
    expect(expiresAt - Date.now()).toBeGreaterThan(59 * 60_000);
  });
  it("refuses a repo that isn't a bucket", async () => {
    await expect(r2VideoLink("azmain/videos", "a.mp4")).rejects.toThrow(/isn't an R2 bucket/);
  });
});

describe("presign", () => {
  afterEach(() => vi.unstubAllEnvs());
  it("signs exactly as aws4fetch does", async () => {
    vi.stubEnv("R2_ACCOUNT_ID", "acct123");
    const at = new Date("2026-12-18T09:00:00Z");
    const client = new AwsClient({ accessKeyId: "AKID", secretAccessKey: "secret", service: "s3", region: "auto" });
    for (const [method, key] of [["GET", "images/u/1f0e-thumb"], ["PUT", "mirpur/VID 1+(2).mp4"], ["HEAD", "a/b.webp"]] as const) {
      const url = new URL(`https://acct123.r2.cloudflarestorage.com/bucket-1/${encodeKey(key)}`);
      url.searchParams.set("X-Amz-Expires", "900");
      const theirs = await client.sign(url.toString(), { method, aws: { signQuery: true, datetime: "20261218T090000Z" } });
      const ours = presign({ method, bucket: "bucket-1", key, accessKeyId: "AKID", secretAccessKey: "secret", seconds: 900, at });
      expect(new URL(ours).searchParams.get("X-Amz-Signature")).toBe(new URL(theirs.url).searchParams.get("X-Amz-Signature"));
      expect(new URL(ours).pathname).toBe(new URL(theirs.url).pathname);
    }
  });
});

describe("image links", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });
  const env = () => {
    vi.stubEnv("R2_ACCOUNT_ID", "acct123");
    vi.stubEnv("R2_BUCKET", "dhakavqa-videos");
    vi.stubEnv("R2_ACCESS_KEY_ID", "READ");
    vi.stubEnv("R2_SECRET_ACCESS_KEY", "read-secret");
    vi.stubEnv("R2_UPLOAD_ACCESS_KEY_ID", "WRITE");
    vi.stubEnv("R2_UPLOAD_SECRET_ACCESS_KEY", "write-secret");
  };
  it("hands out the same read link all hour, good for at least an hour", () => {
    env();
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-18T09:05:00Z"));
    const first = r2ImageLink("images/u/x");
    vi.setSystemTime(new Date("2026-12-18T09:55:00Z"));
    expect(r2ImageLink("images/u/x")).toBe(first);
    const link = new URL(first);
    expect(link.searchParams.get("X-Amz-Date")).toBe("20261218T090000Z");
    expect(link.searchParams.get("X-Amz-Expires")).toBe("7200");
    expect(link.searchParams.get("X-Amz-Credential")).toMatch(/^READ\//);
    vi.setSystemTime(new Date("2026-12-18T10:00:00Z"));
    expect(r2ImageLink("images/u/x")).not.toBe(first);
  });
  it("never asks R2 for a link over seven days", () => {
    env();
    expect(new URL(r2ImageLink("images/u/x", 30 * 86400)).searchParams.get("X-Amz-Expires")).toBe(String(7 * 86400));
  });
  it("signs uploads with the write token, for the image and its thumbnail", () => {
    env();
    const { url, thumbUrl } = r2PutLinks("images/u/x");
    expect(new URL(url).pathname).toBe("/dhakavqa-videos/images/u/x");
    expect(new URL(thumbUrl).pathname).toBe(`/dhakavqa-videos/${thumbKey("images/u/x")}`);
    expect(new URL(url).searchParams.get("X-Amz-Credential")).toMatch(/^WRITE\//);
    expect(new URL(url).searchParams.get("X-Amz-Expires")).toBe("900");
  });
});
