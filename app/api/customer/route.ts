import { currentCustomer, customerOrders, signInWithGoogle, signInWithPassword, signOutCustomer, signUpWithPassword } from "@/lib/server/customers";
import { errorResponse } from "@/lib/server/store";

export const dynamic = "force-dynamic";

/** The signed-in customer and their order history. */
export async function GET(request: Request) {
  try {
    const customer = await currentCustomer(request);
    return Response.json(customer ? { customer, ...(await customerOrders(customer)) } : { customer: null, orders: [], lastDetails: null }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return errorResponse(error);
  }
}

/**
 * Sign in. Body is one of:
 * { credential } (Google Identity Services), { mode: "signin", email, password } or { mode: "signup", name, email, password }.
 */
export async function POST(request: Request) {
  try {
    const body = (await request.json()) as { credential?: string; mode?: string; name?: string; email?: string; password?: string };
    const { customer, cookie } = body.mode === "signup" ? await signUpWithPassword(request, body)
      : body.mode === "signin" ? await signInWithPassword(request, body)
      : await signInWithGoogle(request, String(body.credential ?? ""));
    return Response.json({ customer, ...(await customerOrders(customer)) }, { headers: { "Set-Cookie": cookie } });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE(request: Request) {
  try {
    return Response.json({ ok: true }, { headers: { "Set-Cookie": await signOutCustomer(request) } });
  } catch (error) {
    return errorResponse(error);
  }
}
