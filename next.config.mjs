/** @type {import('next').NextConfig} */
const nextConfig = {
  // Engine processes and the SDK must stay server-side Node modules.
  serverExternalPackages: ["@anthropic-ai/sdk"],
  devIndicators: false,
  // Self-contained server for the desktop build (electron-builder ships .next/standalone).
  output: "standalone",
};
export default nextConfig;
