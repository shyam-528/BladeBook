import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /*
   * Remote photos (gallery, barber and shop images) must be allowlisted here
   * before next/image can load them. No photo host exists yet; when real
   * photos arrive add its exact origin, for example:
   *
   *   images: {
   *     remotePatterns: [{ protocol: "https", hostname: "photos.example.com" }],
   *   },
   */
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
