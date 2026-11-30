import { describe, expect, it } from "vitest";
import { ChannelError, createChannel } from "./channel";
import { FakeAdapter, OWNER } from "./testing";

const message = { subject: "Weekly digest", text: "3 runs, 1 needs you." };

describe("createChannel", () => {
  it("sends to the owner's address", async () => {
    const adapter = new FakeAdapter();
    const channel = createChannel({ adapter, owner: () => ` ${OWNER.toUpperCase()} ` });

    await channel.send(message);

    expect(adapter.sent).toEqual([{ to: OWNER, message }]);
  });

  it("replies to the owner, never to whoever sent the message", async () => {
    const adapter = new FakeAdapter();
    const channel = createChannel({ adapter, owner: () => OWNER });

    await channel.reply({ id: "m1", threadId: "t1" }, message);

    expect(adapter.sent).toEqual([
      { to: OWNER, owners: [OWNER], target: { id: "m1", threadId: "t1" }, message },
    ]);
  });

  it("with several addresses, sends to the first and lets a reply reach any of them", async () => {
    const adapter = new FakeAdapter();
    const owners = [OWNER, "Invoices@Example.org", OWNER];
    const channel = createChannel({ adapter, owner: () => owners });

    await channel.send(message);
    await channel.reply({ id: "m1", threadId: "t1" }, message);

    expect(adapter.sent).toEqual([
      { to: OWNER, message },
      {
        to: OWNER,
        owners: [OWNER, "invoices@example.org"],
        target: { id: "m1", threadId: "t1" },
        message,
      },
    ]);
  });

  it("reads the owner on every send, so a settings change applies at once", async () => {
    const adapter = new FakeAdapter();
    let owner = OWNER;
    const channel = createChannel({ adapter, owner: () => owner });

    await channel.send(message);
    owner = "new@example.com";
    await channel.send(message);

    expect(adapter.sent.map((s) => s.to)).toEqual([OWNER, "new@example.com"]);
  });

  it("refuses to send with no owner, or an owner that isn't one plain address", async () => {
    const adapter = new FakeAdapter();
    for (const owner of [
      null,
      "",
      "Owner <owner@example.com>",
      "a@x.io, b@x.io",
      [],
      // One bad entry makes the whole list a misconfiguration, never a shorter list.
      [OWNER, "not an address"],
    ]) {
      const channel = createChannel({ adapter, owner: () => owner });
      await expect(channel.send(message)).rejects.toMatchObject({ code: "not_configured" });
    }
    expect(adapter.sent).toEqual([]);
  });

  it("refuses on a channel that can't send", async () => {
    const adapter = new FakeAdapter({ capabilities: { send: false } });
    const channel = createChannel({ adapter, owner: () => OWNER });

    const error = await channel.send(message).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ChannelError);
    expect(error).toMatchObject({ code: "unsupported" });
  });
});
