import { NextRequest, NextResponse } from "next/server";
import * as mcpServerRepo from "@/lib/repositories/mcpServerRepository";
import {
  detectOAuthRequirement,
  updateServerOAuthStatus,
  isTokenExpired,
  OAuthStatus,
} from "@/lib/mcp/oauth-detection";
import type {
  OAuthDetectionResult,
  OAuthStatus as OAuthStatusType,
} from "@/lib/mcp/oauth-detection";
import { ServerOAuthProvider } from "@/lib/mcp/oauth-provider";
import { auth } from "@modelcontextprotocol/client";
import { requireOwner } from "@/lib/auth/requireOwner";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

interface CheckOAuthResponse {
  serverId: string;
  requiresAuth: boolean;
  connected: boolean;
  oauthStatus: OAuthStatusType;
  authorizationUrl?: string;
  error?: string;
}

/**
 * GET /api/mcp/oauth/check/[serverId]
 *
 * Checks OAuth status for an MCP server. If OAuth is required and not connected,
 * generates the authorization URL for the client to redirect to.
 */
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ serverId: string }> },
): Promise<NextResponse<CheckOAuthResponse>> {
  const access = await requireOwner();
  if (!access.ok) return access.response;
  const { serverId } = await params;

  // Fetch HTTP server from database (only HTTP servers can use OAuth)
  console.log(`[OAuth API] Fetching server with id: ${serverId} from database...`);
  const server = await mcpServerRepo.getHttpById(serverId);

  if (!server || !server.url) {
    return NextResponse.json(
      {
        serverId,
        requiresAuth: false,
        connected: false,
        oauthStatus: OAuthStatus.NOT_REQUIRED,
        error: "HTTP server not found",
      },
      { status: 404 },
    );
  }

  console.log(`[OAuth API] Server found: ${server?.name}`);

  // Check if already connected with valid tokens
  if (server.oauthStatus === OAuthStatus.CONNECTED && server.authTokens) {
    const tokens = server.authTokens as { expires_at?: number };
    if (!isTokenExpired(tokens)) {
      return NextResponse.json({
        serverId,
        requiresAuth: true,
        connected: true,
        oauthStatus: OAuthStatus.CONNECTED,
      });
    }
    await updateServerOAuthStatus(serverId, OAuthStatus.EXPIRED);
  }

  // A configured client says OAuth is required; probing can't, since some servers answer
  // everything but tool calls without credentials.
  const serverUrl = server.url!;
  const detection: OAuthDetectionResult = server.oauthClient
    ? { requiresAuth: true }
    : await detectOAuthRequirement(serverUrl);

  if (!detection.requiresAuth) {
    await updateServerOAuthStatus(serverId, OAuthStatus.NOT_REQUIRED);
    return NextResponse.json({
      serverId,
      requiresAuth: false,
      connected: false,
      oauthStatus: OAuthStatus.NOT_REQUIRED,
    });
  }

  await updateServerOAuthStatus(serverId, OAuthStatus.REQUIRED);

  const authProvider = new ServerOAuthProvider(server);

  try {
    // The SDK runs discovery, scope selection, registration and PKCE, so the authorization
    // request matches what its token exchange in the callback expects. A configured scope is
    // passed here because the SDK prefers the server's advertised scopes to the client metadata.
    const result = await auth(authProvider, {
      serverUrl,
      scope: authProvider.requestedScope ?? detection.scope,
      resourceMetadataUrl: toUrl(detection.resourceMetadataUrl),
    });

    if (result === "AUTHORIZED") {
      // A stored refresh token was still good: no sign-in needed.
      await mcpServerRepo.markConnected(serverId);
      return NextResponse.json({
        serverId,
        requiresAuth: true,
        connected: true,
        oauthStatus: OAuthStatus.CONNECTED,
      });
    }

    const authorizationUrl = authProvider.pendingAuthorizationUrl;
    if (!authorizationUrl) throw new Error("The SDK did not produce an authorization URL.");
    return NextResponse.json({
      serverId,
      requiresAuth: true,
      connected: false,
      oauthStatus: OAuthStatus.REQUIRED,
      authorizationUrl: authorizationUrl.toString(),
    });
  } catch (error) {
    console.error("[OAuth API] Error:", error);
    return NextResponse.json({
      serverId,
      requiresAuth: true,
      connected: false,
      oauthStatus: OAuthStatus.REQUIRED,
      error: error instanceof Error ? error.message : "Failed to generate authorization URL",
    });
  }
}

function toUrl(value: string | undefined): URL | undefined {
  if (!value) return undefined;
  try {
    return new URL(value);
  } catch {
    return undefined;
  }
}
