import { voidBill } from "@/lib/server/bills";
import { errorResponse, HttpError, requireAdmin } from "@/lib/server/store";

export const dynamic = "force-dynamic";

/** { action: "void", reason } cancels a store bill (dev and super admins only). */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const admin = await requireAdmin(request);
    const body = (await request.json()) as { action?: string; reason?: string };
    if (body.action !== "void") throw new HttpError(400, "Unknown action");
    return Response.json({ bill: await voidBill(admin, (await params).id, String(body.reason ?? "")) });
  } catch (error) {
    return errorResponse(error);
  }
}
