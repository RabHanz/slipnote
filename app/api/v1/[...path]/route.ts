import { NextRequest } from "next/server";
import { handleV1 } from "@/lib/capabilities/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Props = { params: Promise<{ path: string[] }> };
const handle = async (request: NextRequest, { params }: Props) => handleV1(request, (await params).path);

export { handle as GET, handle as POST, handle as PATCH, handle as PUT, handle as DELETE };
