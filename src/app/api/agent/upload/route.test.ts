import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

type Upload = [buffer: Buffer, key: string, type: string, name: string];
const uploadFile = vi.fn(async (...[, key]: Upload) => `/api/files/${key}`);
vi.mock("@/lib/storage/upload", () => ({
  uploadFile: (...a: Upload) => uploadFile(...a),
  uploadLargeFile: (...a: Upload) => uploadFile(...a),
}));
vi.mock("@/lib/auth/requireOwner", () => ({
  requireOwner: async () => ({
    ok: true,
    owner: { email: "owner@example.com", sessionId: "s", local: false },
  }),
}));

const { POST } = await import("./route");

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

function post(content: BlobPart, name: string, type: string) {
  const form = new FormData();
  form.append("file", new File([content], name, { type }));
  return POST(new NextRequest("http://x/api/agent/upload", { method: "POST", body: form }));
}

beforeEach(() => uploadFile.mockClear());

describe("POST /api/agent/upload", () => {
  it("refuses a text file renamed to .png, storing nothing", async () => {
    const res = await post("not an image", "receipt.png", "image/png");
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body).toMatchObject({ field: "content", code: "type_mismatch" });
    expect(body.error).toContain("receipt.png");
    expect(uploadFile).not.toHaveBeenCalled();
  });

  it("stores a real PNG under the verified type and extension", async () => {
    const res = await post(PNG, "Receipt.PNG", "image/png");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.type).toBe("image/png");
    expect(body.key).toMatch(/^[0-9a-f-]{36}\.png$/);
    expect(uploadFile).toHaveBeenCalledWith(
      expect.any(Buffer),
      body.key,
      "image/png",
      "Receipt.PNG",
    );
  });

  it("stores the canonical type, never the claim (image/jpg → image/jpeg)", async () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0]);
    const body = await (await post(jpeg, "r.jpeg", "image/jpg")).json();
    expect(body.type).toBe("image/jpeg");
    expect(body.key).toMatch(/\.jpg$/);
  });

  it("stores a JPEG uploaded as a PNG as the JPEG it is", async () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0]);
    const body = await (await post(jpeg, "receipt.png", "image/png")).json();
    expect(body.type).toBe("image/jpeg");
    expect(body.key).toMatch(/\.jpg$/);
  });

  it("reads an octet-stream CSV as text/csv", async () => {
    const body = await (await post("a,b\n1,2\n", "t.csv", "application/octet-stream")).json();
    expect(body.type).toBe("text/csv");
  });

  it("refuses a CSV that isn't UTF-8", async () => {
    const res = await post(new Uint8Array([0x63, 0x61, 0x66, 0xe9]), "t.csv", "text/csv");
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: "not_text" });
  });
});
