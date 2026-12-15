"use client";

import { useState } from "react";
import { checkOAuth, type MCPServerView } from "@/services/mcpService";

/**
 * Sign-in and on/off for one server, with the busy state and the error to show beside it.
 * Shared by the grid's card and the server's own page.
 */
export function useServerActions(
  server: MCPServerView,
  {
    onToggle,
    onChecked,
  }: { onToggle: (enabled: boolean) => Promise<unknown>; onChecked: () => void },
) {
  const [signingIn, setSigningIn] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const signIn = async () => {
    setSigningIn(true);
    setError(null);
    try {
      const result = await checkOAuth(server.id);
      if (result.authorizationUrl) {
        window.location.href = result.authorizationUrl;
        return;
      }
      if (result.error) setError(result.error);
      onChecked();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Sign-in check failed");
    }
    setSigningIn(false);
  };

  const toggle = () => {
    setError(null);
    // A refusal (stdio off on this install) is explained, not silently undone.
    onToggle(!server.enabled).catch((e) =>
      setError(e instanceof Error ? e.message : "Couldn't change it"),
    );
  };

  return { signIn, signingIn, toggle, error, setError };
}
