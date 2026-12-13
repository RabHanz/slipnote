import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db/client";

export const runtime = "nodejs";

/** Serve an uploaded campaign file. Instagram fetches it from here. */
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ token: string; name: string }> }
) {
  const { token } = await params;
  const file = await prisma.mediaFile.findUnique({
    where: { token },
    select: { name: true, mimeType: true, size: true, data: true },
  });
  if (!file) return new NextResponse("Not found", { status: 404 });
  return new NextResponse(new Uint8Array(file.data), {
    headers: {
      "Content-Type": file.mimeType,
      "Content-Length": String(file.size),
      "Content-Disposition": `inline; filename="${file.name}"`,
      "Cache-Control": "public, max-age=31536000, immutable",
      "X-Robots-Tag": "noindex",
    },
  });
}
