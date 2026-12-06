import * as configRepo from "@/lib/repositories/configRepository";
import * as channelSettingRepo from "@/lib/repositories/channelSettingRepository";
import * as mcpServerRepo from "@/lib/repositories/mcpServerRepository";
import * as memoryRepo from "@/lib/repositories/memoryRepository";
import { CONFIG_KEYS, fallbackOf } from "@/lib/config/catalog";
import type { SettingsTags } from "./sections";

const attempt = async <T>(read: () => Promise<T>): Promise<T | null> => {
  try {
    return await read();
  } catch {
    return null;
  }
};

/** The small tags beside the nav items: four cheap reads, and a failed one drops its tag. */
export async function readSettingsTags(): Promise<SettingsTags> {
  const [currency, servers, email, memories] = await Promise.all([
    attempt(() => configRepo.get("currency")),
    attempt(() => mcpServerRepo.count()),
    attempt(() => channelSettingRepo.get("email")),
    attempt(() => memoryRepo.count()),
  ]);
  const tags: SettingsTags = {};
  tags.general = currency?.value ?? fallbackOf(CONFIG_KEYS.currency);
  if (servers !== null) tags.connections = String(servers);
  if (email) tags.email = email.enabled ? "on" : "off";
  if (memories !== null) tags.memory = String(memories);
  return tags;
}
