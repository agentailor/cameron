/** Resend's response shapes, as far as this adapter reads them. */

export interface ResendList<T> {
  object: "list";
  has_more: boolean;
  data: T[];
}

export interface ResendInbox {
  id: string;
  email_address: string;
  from_name: string | null;
}

export interface ResendAgent {
  actions: string[] | null;
}

export interface ResendThread {
  id: string;
  /** Last activity, ISO 8601. */
  received_at: string;
}

export interface ResendThreadEmail {
  id: string;
  direction: "inbound" | "outbound";
  received_at: string;
}

export type ResendAuthResult = "pass" | "fail" | "gray" | "processing_failed" | "unknown";

export interface ResendReceivedEmail {
  id: string;
  from: string;
  to: string[];
  created_at: string;
  subject: string | null;
  html: string | null;
  text: string | null;
  headers: Record<string, string | string[]> | null;
  reply_to: string[] | null;
  message_id: string | null;
  authentication: {
    spf: ResendAuthResult;
    dkim: ResendAuthResult;
    dmarc: ResendAuthResult;
  } | null;
  attachments:
    | {
        id: string;
        filename: string | null;
        content_type: string | null;
        size: number | null;
      }[]
    | null;
}

export interface ResendAttachment {
  id: string;
  download_url: string;
  expires_at: string;
}
