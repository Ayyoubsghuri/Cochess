/** @type {import('next').NextConfig} */
const nextConfig = {
  // Engine processes and the SDK must stay server-side Node modules.
  serverExternalPackages: ["@anthropic-ai/sdk"],
  devIndicators: false,
};
export default nextConfig;
