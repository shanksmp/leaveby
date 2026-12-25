import type { NextConfig } from "next";

const config: NextConfig = {
  poweredByHeader: false,
  async headers() {
    // Both change only when the app is rebuilt, so let browsers and the CDN keep them for a day.
    return ["/network.json", "/maplibre/:file*"].map((source) => ({
      source, headers: [{ key: "Cache-Control", value: "public, max-age=86400, stale-while-revalidate=604800" }],
    }));
  },
};
export default config;
