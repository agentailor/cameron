import { ALLOW_STDIO_ENV } from "@/lib/config/hostedFeatures";
import { CallbackUrl } from "./CallbackUrl";

/**
 * What only someone setting up a server by hand needs: the OAuth callback URL and why stdio
 * servers are off. Folded under the grid, so the page leads with the connections themselves.
 */
export function DeveloperDetails({
  callbackUrl,
  callbackProblem,
  stdioAllowed,
}: {
  callbackUrl: string | null;
  callbackProblem?: string;
  stdioAllowed: boolean;
}) {
  return (
    <details className="border-border group border-t pt-4">
      <summary className="text-muted-foreground hover:text-foreground cursor-pointer font-mono text-[11px] tracking-[0.12em] uppercase">
        For developers
      </summary>
      <div className="mt-4 flex max-w-2xl flex-col gap-4">
        <div className="space-y-1.5">
          <p className="text-muted-foreground m-0 text-xs">
            OAuth callback URL, for servers that need an OAuth client you create yourself:
          </p>
          <CallbackUrl url={callbackUrl} problem={callbackProblem} />
        </div>
        {!stdioAllowed && (
          <p className="text-muted-foreground m-0 text-xs leading-relaxed">
            Stdio servers are off on this install: a stdio server is a program Cameron starts with
            its own access to your data. Saved ones stay listed but aren&apos;t started. To allow
            them, set <code className="font-mono">{ALLOW_STDIO_ENV}=true</code> and restart.
          </p>
        )}
      </div>
    </details>
  );
}
