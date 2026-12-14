"use client";

import { useState } from "react";

/**
 * A server's picture: the icon Cameron saved for it (served from Cameron's own `/api`), or a
 * letter tile in a colour fixed by its name, so a server without an icon is still recognisable
 * and keeps the same look across reloads. Decorative: the server's name is always beside it.
 */

// Dark enough for a white letter (≥ 4.5:1), none of them amber: amber means "waiting on you".
const TILE_COLOURS = ["#2a5db0", "#1f6f52", "#7b3d94", "#a8423a", "#3c4a8f", "#2c6672", "#6b5a2e"];

export function monogramOf(label: string): { letter: string; colour: string } {
  const letter =
    label
      .replace(/[^\p{L}\p{N}]/gu, "")
      .charAt(0)
      .toUpperCase() || "?";
  let hash = 0;
  for (const char of label.toLowerCase()) hash = (hash * 31 + char.codePointAt(0)!) >>> 0;
  return { letter, colour: TILE_COLOURS[hash % TILE_COLOURS.length] };
}

export function ServerIcon({
  iconUrl,
  label,
  size = 32,
  muted = false,
}: {
  iconUrl: string | null;
  /** The name shown beside it: the server's title, else its configured name. */
  label: string;
  size?: number;
  /** A server that is off is drawn faded. */
  muted?: boolean;
}) {
  const [failed, setFailed] = useState<string | null>(null);
  const radius = Math.round(size * 0.25);
  const box = {
    width: size,
    height: size,
    borderRadius: radius,
    opacity: muted ? 0.55 : 1,
  };

  if (iconUrl && failed !== iconUrl) {
    return (
      <span
        aria-hidden="true"
        className="border-border flex shrink-0 items-center justify-center overflow-hidden border bg-white"
        style={box}
      >
        {/* eslint-disable-next-line @next/next/no-img-element -- a small same-origin icon */}
        <img
          src={iconUrl}
          alt=""
          className="h-[78%] w-[78%] object-contain"
          onError={() => setFailed(iconUrl)}
        />
      </span>
    );
  }

  const { letter, colour } = monogramOf(label);
  return (
    <span
      aria-hidden="true"
      className="flex shrink-0 items-center justify-center font-semibold text-white"
      style={{ ...box, background: colour, fontSize: Math.round(size * 0.45) }}
    >
      {letter}
    </span>
  );
}
