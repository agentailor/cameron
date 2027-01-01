import { expect, it } from "vitest";
import { gaugeLevel } from "./limits";

it.each([
  [0, "low"],
  [49, "low"],
  [50, "medium"],
  [79, "medium"],
  [80, "high"],
  [140, "high"],
])("%i messages of 100 is %s", (sent, level) => expect(gaugeLevel(sent, 100)).toBe(level));
