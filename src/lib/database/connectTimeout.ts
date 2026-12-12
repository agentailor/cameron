import { Client, type ClientConfig } from "pg";

/**
 * A connect attempt that fails after this long, instead of waiting for the OS to give up (about
 * two minutes against a host that drops packets). pg's default is no limit.
 */
export const DB_CONNECT_TIMEOUT_MS = 5000;

/**
 * Pass as a pool's `Client`. The limit is on the client's own connect, never the pool's
 * `connectionTimeoutMillis`: pg-pool also uses that to cap how long a query waits for a free
 * client, so a burst of work would start to fail after the same few seconds.
 */
export class TimedConnectClient extends Client {
  constructor(config?: string | ClientConfig) {
    const base = typeof config === "string" ? { connectionString: config } : (config ?? {});
    super({ ...base, connectionTimeoutMillis: DB_CONNECT_TIMEOUT_MS });
  }
}
