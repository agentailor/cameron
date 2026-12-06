import { readModelSettings } from "@/lib/agent/modelSettings";
import { readOwnerSettings } from "@/lib/config/ownerConfig";
import * as threadRepo from "@/lib/repositories/threadRepository";
import * as transactionRepo from "@/lib/repositories/transactionRepository";
import { hasData, nextStep, type FirstRunState } from "./steps";

/** Read from the stored data on every call: nothing records that the owner "finished". */
export async function readFirstRun(): Promise<FirstRunState> {
  const [model, settings, transactions, chats] = await Promise.all([
    readModelSettings(),
    readOwnerSettings(),
    transactionRepo.list({ limit: 1 }),
    threadRepo.list({ limit: 1 }),
  ]);
  const isSet = (key: string) => settings.some((s) => s.key === key && s.isSet);
  const timezoneSet = isSet("timezone");
  return {
    step: nextStep({
      modelConfigured: model !== null,
      currencySet: isSet("currency"),
      timezoneSet,
    }),
    timezoneSet,
    currency: settings.find((s) => s.key === "currency" && s.isSet)?.value ?? null,
    hasData: hasData({ transactions: transactions.rows.length, chats: chats.rows.length }),
  };
}
