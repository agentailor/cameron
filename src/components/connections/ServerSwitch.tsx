"use client";

/** The on/off switch for one server. Ink when on: amber is kept for what waits on the owner. */
export function ServerSwitch({
  on,
  label,
  onChange,
  size = "sm",
}: {
  on: boolean;
  /** The server's name, for the accessible label. */
  label: string;
  onChange: () => void;
  size?: "sm" | "md";
}) {
  const track = size === "md" ? "h-6 w-11" : "h-5 w-9";
  const knob = size === "md" ? "h-5 w-5" : "h-4 w-4";
  const shift = size === "md" ? "translate-x-[22px]" : "translate-x-[18px]";
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={`${on ? "Turn off" : "Turn on"} ${label}`}
      onClick={onChange}
      className={`focus-visible:ring-brand relative inline-flex ${track} shrink-0 cursor-pointer items-center rounded-full transition-colors focus-visible:ring-2 focus-visible:outline-none ${
        on ? "bg-foreground" : "bg-border"
      }`}
    >
      <span
        className={`bg-card block ${knob} rounded-full shadow-sm transition-transform ${
          on ? shift : "translate-x-0.5"
        }`}
      />
    </button>
  );
}
