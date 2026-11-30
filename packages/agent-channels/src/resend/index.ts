export {
  createResendAdapter,
  repliesOnlyToOwner,
  toAuthResult,
  toMalwareScan,
  MAX_THREAD_PAGES,
  MAX_EMAIL_PAGES,
  AGENT_CHECK_TTL_MS,
  type ResendAdapterOptions,
} from "./adapter";
export { createResendClient, ResendError, RESEND_API_URL, type ResendClient } from "./client";
export { checkResendInbox, type InboxCheck, type InboxProblem } from "./check";
