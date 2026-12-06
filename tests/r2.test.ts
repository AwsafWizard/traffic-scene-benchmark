import { afterEach, describe, expect, it, vi } from "vitest";
import { encodeKey, isR2Repo, parseListing, r2VideoLink } from "../src/server/r2";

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
