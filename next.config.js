/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // Keep heavy server-only packages out of the client bundle.
  serverExternalPackages: ["pdf-parse", "pdfjs-dist"],
};

module.exports = nextConfig;
