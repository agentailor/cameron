import { SPEND_LIMIT_LINKS, spendLimitLinkFor } from "@/lib/config/spendLimits";

const linkClass = "text-foreground underline underline-offset-2";

/** Cameron has no budget of its own yet, so the cap lives with the provider. Copy only. */
export const SpendLimitNotice = ({
  providerId,
  className = "",
}: {
  providerId: string;
  className?: string;
}) => {
  const link = spendLimitLinkFor(providerId);
  const links = link ? [link] : Object.values(SPEND_LIMIT_LINKS);
  return (
    <p
      className={`text-muted-foreground text-[13px] leading-relaxed ${className}`}
      data-testid="spend-limit-notice"
    >
      Cameron has no spending limit of its own yet, so set one with your provider: most let you cap
      spend on the account or the API key. See{" "}
      {links.map((l, i) => (
        <span key={l.href}>
          {i > 0 && (i === links.length - 1 ? ", or " : ", ")}
          <a href={l.href} target="_blank" rel="noopener noreferrer" className={linkClass}>
            {l.label}
          </a>
        </span>
      ))}
      .
    </p>
  );
};
