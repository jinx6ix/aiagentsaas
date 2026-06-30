// next.config.js
/** @type {import('next').NextConfig} */

const { withSentryConfig } = require("@sentry/nextjs");

const nextConfig = {
  experimental: {
    serverComponentsExternalPackages: [
      "@sparticuz/chromium",
      "puppeteer-core",
    ],
  },

  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "*.supabase.co",
      },
      {
        protocol: "https",
        hostname: "res.cloudinary.com",
      },
    ],
  },

  async headers() {
    return [
      {
        source: "/embed/:path*",
        headers: [
          {
            key: "Access-Control-Allow-Origin",
            value: "*",
          },
          {
            key: "Access-Control-Allow-Methods",
            value: "GET, OPTIONS",
          },
          {
            key: "Cache-Control",
            value: "public, max-age=3600",
          },
        ],
      },

      {
        source: "/api/webhook/:path*",
        headers: [
          {
            key: "Access-Control-Allow-Origin",
            value: "*",
          },
          {
            key: "Access-Control-Allow-Methods",
            value: "POST, OPTIONS",
          },
          {
            key: "Access-Control-Allow-Headers",
            value: "Content-Type",
          },
        ],
      },
    ];
  },

  async rewrites() {
    return [
      {
        source: "/embed/widget.js",
        destination: "/public/embed/widget.js",
      },
    ];
  },
};


module.exports = withSentryConfig(
  nextConfig,
  {
    org: process.env.SENTRY_ORG || "cyhostseo",
    project: process.env.SENTRY_PROJECT || "safarisaas",

    silent: !process.env.CI,

    widenClientFileUpload: true,

    tunnelRoute: "/monitoring",

    hideSourceMaps: true,

    disableLogger: true,

    webpack: {
      automaticVercelMonitors: true,

      treeshake: {
        removeDebugLogging: true,
      },
    },
  }
);