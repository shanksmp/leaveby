import type { NextConfig } from "next";

// What the page may load: itself, and map tiles and lettering from OpenFreeMap. Next puts small scripts in the page, hence 'unsafe-inline'.
const policy = [
  "default-src 'self'", "script-src 'self' 'unsafe-inline'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob:",
  "connect-src 'self' https://tiles.openfreemap.org", "worker-src 'self' blob:", "object-src 'none'", "base-uri 'self'", "form-action 'self'", "frame-ancestors 'none'",
].join("; ");
const live = process.env.NODE_ENV === "production"; // development tools need more freedom

const config: NextConfig = {
  poweredByHeader: false,
  async headers() {
    // These change only when the app is rebuilt, so let browsers and the CDN keep them for a day.
    const kept = ["/network.json", "/addresses.json", "/places.json", "/maplibre/:file*", "/walk/:file*"].map((source) => ({
      source, headers: [{ key: "Cache-Control", value: "public, max-age=86400, stale-while-revalidate=604800" }],
    }));
    return [...kept, { source: "/:path*", headers: [
      ...(live ? [{ key: "Content-Security-Policy", value: policy }] : []),
      { key: "Cross-Origin-Opener-Policy", value: "same-origin" }, { key: "X-Frame-Options", value: "DENY" },
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
      { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(self)" },
    ] }];
  },
};
export default config;
