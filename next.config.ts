import type { NextConfig } from "next";
import { FIXED_SECURITY_HEADERS } from "./src/lib/security/headers";

const nextConfig: NextConfig = {
  // The floating dev badge overlaps the chat composer at the bottom of the viewport.
  devIndicators: false,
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
  // The fixed security headers on everything, build assets included; the proxy adds the CSP.
  async headers() {
    const headers = Object.entries(FIXED_SECURITY_HEADERS).map(([key, value]) => ({ key, value }));
    return [{ source: "/:path*", headers }];
  },
};

export default nextConfig;
