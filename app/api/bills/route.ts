import { validateRange } from "@/lib/server/analytics";
import { assertBillingRole, createBill, listBills, priceBill } from "@/lib/server/bills";
import { errorResponse, HttpError, requireAdmin } from "@/lib/server/store";
import type { NewBillInput } from "@/lib/store-core";

export const dynamic = "force-dynamic";

const istToday = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);

/** Store bills for ?from=YYYY-MM-DD&to=YYYY-MM-DD (IST), today by default. Billing roles only. */
export async function GET(request: Request) {
  try {
    const admin = await requireAdmin(request);
    assertBillingRole(admin);
    const params = new URL(request.url).searchParams;
    let range: { from: string; to: string };
    try { range = validateRange(params.get("from") ?? istToday(), params.get("to") ?? istToday()); } catch (e) { throw new HttpError(400, (e as Error).message); }
    const shop = params.get("shop") || undefined;
    return Response.json({ bills: await listBills(range.from, range.to, shop), ...range }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return errorResponse(error);
  }
}

/** Save a new bill ({ preview: true } only works out the totals without saving). */
export async function POST(request: Request) {
  try {
    const admin = await requireAdmin(request);
    assertBillingRole(admin);
    const body = (await request.json()) as NewBillInput & { preview?: boolean };
    if (body.preview) return Response.json(await priceBill(body));
    return Response.json({ bill: await createBill(admin, body) }, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
