import type { NextConfig } from "next";

const dev = process.env.NODE_ENV !== "production";

// Images come from the R2 bucket through signed links, and setters upload them
// straight to it; images not yet moved off Cloudinary still come from there.
// The admin's video uploads go straight to the R2 bucket through signed links.
// Videos on the write page stream through signed links, from the R2 bucket's
// account endpoint or from Hugging Face's CDN (videos not yet moved to R2).
// Nothing else outside our own origin is allowed.
const r2 = process.env.R2_ACCOUNT_ID ? ` https://${process.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com` : "";
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  `img-src 'self' data: blob:${r2} https://res.cloudinary.com`,
  "font-src 'self'",
  `media-src 'self'${r2} https://*.hf.co https://*.huggingface.co`,
  `connect-src 'self'${r2}`,
  "frame-ancestors 'none'",
  "form-action 'self'",
  "base-uri 'self'",
  "object-src 'none'",
].join("; ");

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // /api/dataset puts the README and scripts from dataset-kit/ into the archive it builds.
  // The Benchmark page reads its snapshot from data/ (written by the build, see scripts/bench/snapshot.mts).
  outputFileTracingIncludes: {
    "/api/dataset": ["./dataset-kit/**/*"],
    "/admin/benchmark": ["./data/benchmark-results.json"],
  },
  // A self-contained server bundle for the VPS (deploy/vps). Vercel builds don't set this.
  output: process.env.NEXT_OUTPUT === "standalone" ? "standalone" : undefined,
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Content-Security-Policy", value: csp },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "same-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
        ],
      },
    ];
  },
};

export default nextConfig;
