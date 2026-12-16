/** @type {import('next').NextConfig} */
const nextConfig = {
  output: "standalone",
  // MetaMagic never uses next/image; turning the optimizer off removes the
  // /_next/image endpoint as an attack surface entirely.
  images: { unoptimized: true },
  transpilePackages: ["@metamagic/shared"],
  poweredByHeader: false,
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          // No framing: stops another site overlaying the UI to trick clicks
          // on buttons like "Delete collection" or "Restore originals".
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "same-origin" },
        ],
      },
    ];
  },
  async rewrites() {
    return [
      {
        source: "/api/:path*",
        destination: `${process.env.API_URL ?? "http://127.0.0.1:3801"}/api/:path*`,
      },
    ];
  },
};

export default nextConfig;
