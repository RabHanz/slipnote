import { prisma } from "@/lib/db/client";

export const runtime = "nodejs";

/** A year: a stored file never changes under its token, so caches may keep it. */
const CACHE_FOREVER = "public, max-age=31536000, immutable";

type FileRoute = { params: Promise<{ token: string; name: string }> };

/**
 * Serve a file uploaded for a campaign; Instagram fetches it from this URL.
 * The token finds the file. The name in the path is only there so the URL
 * ends in a readable file name, and is never trusted.
 */
export async function GET(_request: Request, { params }: FileRoute): Promise<Response> {
  const { token } = await params;
  const file = await prisma.mediaFile.findUnique({
    where: { token },
    select: { name: true, mimeType: true, size: true, data: true },
  });
  if (!file) return new Response("Not found", { status: 404 });

  return new Response(new Uint8Array(file.data), {
    headers: {
      "Content-Type": file.mimeType,
      "Content-Length": String(file.size),
      "Content-Disposition": `inline; filename="${file.name}"`,
      "Cache-Control": CACHE_FOREVER,
      "X-Robots-Tag": "noindex",
    },
  });
}
