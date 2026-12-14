import type { NextConfig } from "next";
import { LEGACY_REDIRECTS } from "./src/lib/settings/sections";
import { FIXED_SECURITY_HEADERS } from "./src/lib/security/headers";

const nextConfig: NextConfig = {
  // The floating dev badge overlaps the chat composer at the bottom of the viewport.
  devIndicators: false,
  // Keeps `next dev` from adding upgrade instructions for coding agents to AGENTS.md; Dependabot
  // handles Next upgrades.
  experimental: { agentUpgrade: false },
  // Workspace packages ship TypeScript source, not a build.
  transpilePackages: [
    "@agentailor/mcp-disclosure",
    "@agentailor/agent-tasks",
    "@agentailor/agent-channels",
  ],
  // Emits .next/standalone with a self-contained server.js and only the traced dependencies, so
  // the runtime image needs no node_modules. Required by the `web` service in compose.yaml.
  output: "standalone",
  // Skills and tasks are read from disk at startup, not imported, so tracing cannot infer them.
  outputFileTracingIncludes: {
    "/**": ["./skills/**", "./tasks/**"],
  },
  // The pages that became Settings sections. Temporary, so a link never gets cached past a rename.
  async redirects() {
    return LEGACY_REDIRECTS.map((r) => ({ ...r, permanent: false }));
  },
  // The fixed security headers on everything, build assets included; the proxy adds the CSP.
  async headers() {
    const headers = Object.entries(FIXED_SECURITY_HEADERS).map(([key, value]) => ({ key, value }));
    return [{ source: "/:path*", headers }];
  },
};

export default nextConfig;
