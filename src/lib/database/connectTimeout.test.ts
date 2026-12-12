import net from "node:net";
import { afterAll, describe, expect, it } from "vitest";
import { Pool } from "pg";
import { DB_CONNECT_TIMEOUT_MS, TimedConnectClient } from "./connectTimeout";

// A server that accepts the TCP connection and never speaks Postgres: the connect never finishes,
// like a host that drops packets. No database needed.
const sockets = new Set<net.Socket>();
const silent = net.createServer((socket) => void sockets.add(socket));
const listening = new Promise<number>((resolve) =>
  silent.listen(0, "127.0.0.1", () => resolve((silent.address() as net.AddressInfo).port)),
);
afterAll(() => {
  for (const socket of sockets) socket.destroy();
  return new Promise((resolve) => silent.close(resolve));
});

describe("TimedConnectClient", () => {
  it("fails a connect that never finishes, after the limit", async () => {
    const port = await listening;
    const pool = new Pool({
      connectionString: `postgresql://u:p@127.0.0.1:${port}/x`,
      Client: TimedConnectClient,
    });
    const started = Date.now();
    await expect(pool.query("select 1")).rejects.toThrow(/timeout/i);
    expect(Date.now() - started).toBeLessThan(DB_CONNECT_TIMEOUT_MS + 3000);
    await pool.end().catch(() => {});
  }, 15000);

  it("leaves the pool's own wait for a free client unbounded", async () => {
    const port = await listening;
    const pool = new Pool({
      connectionString: `postgresql://u:p@127.0.0.1:${port}/x`,
      Client: TimedConnectClient,
    });
    expect(pool.options.connectionTimeoutMillis).toBeUndefined();
    await pool.end().catch(() => {});
  });
});
