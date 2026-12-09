/** Where each provider lets you cap spend. Copy only: Cameron stores and enforces nothing. */

export interface SpendLimitLink {
  /** What the link opens, as a phrase after "see": "Anthropic's spend limits". */
  label: string;
  href: string;
}

// Each points at the provider's own docs page that says how to set the limit; the console pages
// themselves need a sign-in.
export const SPEND_LIMIT_LINKS: Record<string, SpendLimitLink> = {
  anthropic: {
    label: "Anthropic's spend limits",
    href: "https://platform.claude.com/docs/en/api/rate-limits#setting-your-own-spend-limit",
  },
  openai: {
    label: "OpenAI's spend limits",
    href: "https://developers.openai.com/api/docs/guides/spend-limits",
  },
  google: {
    label: "Google's project spend caps",
    href: "https://ai.google.dev/gemini-api/docs/billing#project-spend-caps",
  },
  "openai-compatible": {
    label: "OpenRouter's key credit limits",
    href: "https://openrouter.ai/docs/api_reference/limits#credit-limits",
  },
};

export function spendLimitLinkFor(providerId: string): SpendLimitLink | null {
  return SPEND_LIMIT_LINKS[providerId] ?? null;
}
