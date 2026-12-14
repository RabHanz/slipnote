/**
 * POST /api/service/purchase: someone from an Instagram conversation bought.
 * Called with the service token by whatever takes the payment (a Stripe webhook
 * handler, a shop). The buyer is tagged "customer", the sale goes on the spine
 * (so it shows against the post and keyword that started the conversation),
 * and, when the account has a Conversions API dataset, Meta gets a Purchase.
 */
import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { tagContact } from "@/lib/contacts";
import { sendCapiEvent } from "@/lib/integrations";
import { decryptToken } from "@/lib/meta/oauth";
import { serviceAuthLogLine, verifyServiceToken } from "@/lib/service-auth";
import { recordConversion } from "@/lib/spine/conversions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const saleSchema = z
  .object({
    workspace_id: z.string().min(1).max(64),
    /** The account's Instagram id, or Slipnote's own id for it. */
    instagram_account_id: z.string().min(1).max(128),
    igsid: z.string().min(1).max(64),
    value: z.number().nonnegative(),
    currency: z.string().length(3),
    /** The caller's own id for this sale (an order or payment id). The same id twice is one sale. */
    external_id: z.string().min(1).max(200).optional(),
  })
  .strict();

type Sale = z.infer<typeof saleSchema>;
type SellingAccount = { id: string; instagramId: string; capiDatasetId: string | null; capiAccessToken: string | null };

function refuse(error: string, status: number, detail?: unknown): Response {
  return Response.json({ success: false, error, detail }, { status });
}

/**
 * The spine's key for the sale. Without the caller's own id, the same person,
 * amount and (UTC) day count as one sale, so a retried call isn't counted twice.
 */
function saleKey(sale: Sale, accountId: string, cents: number): string {
  const day = new Date().toISOString().slice(0, 10);
  return sale.external_id ?? `${accountId}:${sale.igsid}:${cents}:${day}`;
}

async function recordSale(sale: Sale, account: SellingAccount): Promise<void> {
  const cents = Math.round(sale.value * 100);
  await recordConversion(
    sale.workspace_id,
    {
      kind: "purchase",
      source: "service",
      external_id: saleKey(sale, account.id, cents),
      value_cents: cents,
      currency: sale.currency,
    },
    "external:service",
    { instagramAccountId: account.id, igsid: sale.igsid }
  );
}

export async function POST(request: Request): Promise<Response> {
  const auth = verifyServiceToken(request.headers.get("authorization"));
  if (!auth.ok) {
    const logLine = serviceAuthLogLine(auth.reason);
    if (logLine) console.error(logLine);
    return refuse("unauthorized", 401);
  }

  const parsed = saleSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return refuse("invalid_body", 400, parsed.error.flatten());
  const sale = parsed.data;

  const account = await prisma.instagramAccount.findFirst({
    where: { workspaceId: sale.workspace_id, OR: [{ instagramId: sale.instagram_account_id }, { id: sale.instagram_account_id }] },
    select: { id: true, instagramId: true, capiDatasetId: true, capiAccessToken: true },
  });
  if (!account) return refuse("instagram_account_not_connected", 400);

  await tagContact(account.id, sale.igsid, ["customer"]);
  await recordSale(sale, account);

  const { capiDatasetId, capiAccessToken } = account;
  if (!capiDatasetId || !capiAccessToken) return Response.json({ success: true, data: { conversionsApi: "not_configured" } });
  try {
    await sendCapiEvent(capiDatasetId, decryptToken(capiAccessToken), {
      name: "Purchase",
      instagramUserId: account.instagramId,
      igsid: sale.igsid,
      value: sale.value,
      currency: sale.currency.toUpperCase(),
    });
  } catch (error) {
    // The sale is already recorded; only Meta's copy failed, so the caller can tell the two apart.
    return refuse("conversions_api_failed", 502, error instanceof Error ? error.message : String(error));
  }
  return Response.json({ success: true, data: { conversionsApi: "sent" } });
}
