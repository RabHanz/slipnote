import { beforeEach, describe, expect, it, vi } from "vitest";

const { findUnique } = vi.hoisted(() => ({ findUnique: vi.fn() }));
vi.mock("@/lib/db/client", () => ({ prisma: { mediaFile: { findUnique } } }));

import { GET, runtime } from "../app/m/[token]/[name]/route";

function serve(token: string, name = "photo.jpg") {
  return GET(new Request(`https://slipnote.test/m/${token}/${name}`) as Parameters<typeof GET>[0], {
    params: Promise.resolve({ token, name }),
  });
}

beforeEach(() => findUnique.mockReset());

describe("the uploaded file route", () => {
  it("runs on Node", () => expect(runtime).toBe("nodejs"));

  it("serves the stored bytes with headers Instagram can cache", async () => {
    findUnique.mockResolvedValue({ name: "photo.jpg", mimeType: "image/jpeg", size: 3, data: Buffer.from([1, 2, 3]) });
    const res = await serve("tok_1", "anything.png");
    expect(findUnique).toHaveBeenCalledWith({
      where: { token: "tok_1" },
      select: { name: true, mimeType: true, size: true, data: true },
    });
    expect(res.status).toBe(200);
    expect(Object.fromEntries(res.headers)).toEqual({
      "content-type": "image/jpeg",
      "content-length": "3",
      "content-disposition": 'inline; filename="photo.jpg"',
      "cache-control": "public, max-age=31536000, immutable",
      "x-robots-tag": "noindex",
    });
    expect([...new Uint8Array(await res.arrayBuffer())]).toEqual([1, 2, 3]);
  });

  it("answers 404 for an unknown token", async () => {
    findUnique.mockResolvedValue(null);
    const res = await serve("nope");
    expect(res.status).toBe(404);
    expect(await res.text()).toBe("Not found");
  });
});
