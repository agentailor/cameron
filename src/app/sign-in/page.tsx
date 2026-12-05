import { redirect } from "next/navigation";
import { safeReturnTo } from "@/lib/auth/attempt";
import { readSignInConfig, signInMode } from "@/lib/auth/config";
import { currentOwner } from "@/lib/auth/requireOwner";

export const metadata = { title: "Sign in · Cameron AI" };
export const dynamic = "force-dynamic";

const NOTICES: Record<string, string> = {
  refused: "This account isn't an owner of this Cameron. Sign in with the owner's account.",
  failed: "Sign-in didn't complete. Try again.",
  rate_limited: "Too many sign-in attempts. Wait a few minutes, then try again.",
};

const Mark = () => (
  <span className="bg-foreground inline-flex h-12 w-12 items-center justify-center rounded-xl">
    <svg
      width="22"
      height="22"
      viewBox="0 0 24 24"
      fill="none"
      stroke="var(--brand)"
      strokeWidth="2.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="M12 3v18M5 8l7-5 7 5" />
    </svg>
  </span>
);

/** Outside the app shell: the one page anyone may open. docs/SIGN_IN.md. */
export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; next?: string }>;
}) {
  const { error, next } = await searchParams;
  const returnTo = safeReturnTo(next);
  if (await currentOwner()) redirect(returnTo);

  const mode = signInMode(process.env);
  const cfg = readSignInConfig(process.env);
  const notice = error ? NOTICES[error] : undefined;

  return (
    <main className="bg-background flex min-h-screen items-center justify-center px-6">
      <div className="flex w-full max-w-sm flex-col items-center text-center">
        <Mark />
        <h1 className="text-foreground mt-6 text-xl font-semibold">Cameron</h1>
        {mode === "oidc" && cfg ? (
          <>
            {notice && (
              <p
                role="alert"
                className="border-border bg-card text-foreground mt-6 w-full rounded-lg border px-4 py-3 text-sm leading-relaxed"
              >
                {notice}
              </p>
            )}
            <form method="post" action="/api/auth/sign-in" className="mt-8">
              <input type="hidden" name="next" value={returnTo} />
              <button
                type="submit"
                className="bg-brand text-brand-foreground hover:bg-brand-bright inline-flex cursor-pointer items-center rounded-full px-6 py-2.5 text-sm font-medium transition-colors"
              >
                Sign in with {cfg.displayName}
              </button>
            </form>
            <p className="text-muted-foreground mt-4 text-sm">
              Only the owner of this Cameron can sign in.
            </p>
          </>
        ) : (
          <p className="text-muted-foreground mt-6 text-sm leading-relaxed">
            Sign-in isn&apos;t set up on this Cameron yet. The owner turns it on in the
            server&apos;s environment; see docs/SIGN_IN.md.
          </p>
        )}
      </div>
    </main>
  );
}
