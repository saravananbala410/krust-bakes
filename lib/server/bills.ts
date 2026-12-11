import { calculateInclusiveGst } from "@/lib/gst";
import { BILL_PAYMENTS, BILLING_ROLES, billingShops, MAIN_SHOP_ID, sellableCatalog, type AdminUser, type BillLine, type NewBillInput, type StoreBill } from "@/lib/store-core";
import { database, getConfig, HttpError, logAudit, ready } from "./store";

/*
 * In-store (counter) bills. Kept in their own table, apart from online orders. Prices and GST rates
 * always come from the catalogue on the server, never from the browser.
 */

const IST_OFFSET_MINUTES = 330;
let table: Promise<unknown> | null = null;
async function ensureTable() {
  await ready();
  table ??= database().batch([
    database().prepare("CREATE TABLE IF NOT EXISTS store_bills (id TEXT PRIMARY KEY, seq INTEGER NOT NULL UNIQUE, data TEXT NOT NULL, created_at TEXT NOT NULL, status TEXT NOT NULL)"),
    database().prepare("CREATE INDEX IF NOT EXISTS store_bills_created ON store_bills (created_at)"),
  ]);
  await table;
}

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const text = (v: unknown, max: number) => String(v ?? "").trim().replace(/\s+/g, " ").slice(0, max);

export function assertBillingRole(admin: AdminUser) {
  if (!BILLING_ROLES.includes(admin.role)) throw new HttpError(403, "Your role cannot use store billing");
}

/** Works out a bill from catalogue prices: subtotal, discount, GST split by rate, rounding. */
export async function priceBill(input: NewBillInput) {
  const config = await getConfig();
  const catalog = sellableCatalog(config).filter((p) => p.active !== false);
  const rawLines = Array.isArray(input.lines) ? input.lines : [];
  if (!rawLines.length) throw new HttpError(400, "Add at least one item to the bill");
  if (rawLines.length > 100) throw new HttpError(400, "A bill can have at most 100 lines");
  const merged = new Map<string, BillLine>();
  let customCount = 0;
  for (const raw of rawLines) {
    if (raw?.custom) {
      // Last-minute item typed in at the counter (new or seasonal product): name, price and GST from the cashier.
      const name = text(raw.custom.name, 60);
      const price = round2(Number(raw.custom.price));
      const gstRate = Number(raw.custom.gstRate);
      const quantity = Math.floor(Number(raw.quantity));
      if (name.length < 2) throw new HttpError(400, "Give the custom item a name");
      if (!Number.isFinite(price) || price <= 0 || price > 100000) throw new HttpError(400, `Check the price for ${name}`);
      if (!config.settings.gstRates.includes(gstRate)) throw new HttpError(400, `Choose a GST rate for ${name}`);
      if (!Number.isFinite(quantity) || quantity < 1 || quantity > 999) throw new HttpError(400, `Check the quantity for ${name}`);
      customCount++;
      merged.set(`custom-${customCount}`, { productId: "custom", variantId: `custom-${customCount}`, name, variantName: "", hsn: "1905", quantity, unitPrice: price, gstRate, amount: round2(price * quantity), custom: true });
      continue;
    }
    const product = catalog.find((p) => p.id === raw?.productId);
    const variant = product?.variants.find((v) => v.id === raw?.variantId);
    if (!product || !variant) throw new HttpError(400, "An item on the bill is no longer available. Please remove it and add it again.");
    const quantity = Math.floor(Number(raw.quantity));
    if (!Number.isFinite(quantity) || quantity < 1 || quantity > 999) throw new HttpError(400, `Check the quantity for ${product.name}`);
    const key = `${product.id}:${variant.id}`;
    const line = merged.get(key) ?? { productId: product.id, variantId: variant.id, name: product.name, variantName: variant.name, hsn: product.hsn, quantity: 0, unitPrice: variant.price, gstRate: product.gstRate, amount: 0 };
    line.quantity = Math.min(999, line.quantity + quantity);
    line.amount = round2(line.unitPrice * line.quantity);
    merged.set(key, line);
  }
  const lines = [...merged.values()];
  const subtotal = round2(lines.reduce((n, l) => n + l.amount, 0));
  const discountType = input.discountType === "amount" || input.discountType === "percent" ? input.discountType : "none";
  const discountValue = discountType === "none" ? 0 : Math.max(0, Number(input.discountValue) || 0);
  if (discountType === "percent" && discountValue > 100) throw new HttpError(400, "Discount can't be more than 100%");
  const discount = round2(Math.min(subtotal, discountType === "percent" ? (subtotal * discountValue) / 100 : discountValue));
  const total = round2(subtotal - discount);
  const payable = Math.round(total);
  // GST is included in prices; a discount lowers each line in proportion, so GST is worked out on the discounted value.
  const factor = subtotal ? total / subtotal : 0;
  const byRate = new Map<number, { rate: number; taxable: number; cgst: number; sgst: number }>();
  for (const l of lines) {
    const g = calculateInclusiveGst(l.amount * factor, l.gstRate);
    const r = byRate.get(l.gstRate) ?? { rate: l.gstRate, taxable: 0, cgst: 0, sgst: 0 };
    r.taxable = round2(r.taxable + g.taxableValue); r.cgst = round2(r.cgst + g.cgst); r.sgst = round2(r.sgst + g.sgst);
    byRate.set(l.gstRate, r);
  }
  return {
    lines, items: lines.reduce((n, l) => n + l.quantity, 0), subtotal, discountType, discountValue: round2(discountValue), discount, total, payable,
    roundOff: round2(payable - total), gst: [...byRate.values()].sort((a, b) => a.rate - b.rate),
  } satisfies Partial<StoreBill>;
}

export async function createBill(admin: AdminUser, input: NewBillInput): Promise<StoreBill> {
  assertBillingRole(admin);
  if (!BILL_PAYMENTS.includes(input.paymentMethod)) throw new HttpError(400, "Choose how the customer paid: cash, UPI or card");
  const phone = String(input.customerPhone ?? "").replace(/[^\d+]/g, "").slice(0, 15);
  const config = await getConfig();
  const shops = billingShops(config);
  const shop = input.shopId ? shops.find((s) => s.id === input.shopId) : shops.length === 1 ? shops[0] : undefined;
  if (!shop) throw new HttpError(400, input.shopId ? "This shop is switched off or no longer exists. Open the billing page again." : "Choose the shop you are billing for");
  const priced = await priceBill(input);
  const cashReceived = input.paymentMethod === "CASH" && Number(input.cashReceived) > 0 ? round2(Number(input.cashReceived)) : undefined;
  if (cashReceived !== undefined && (cashReceived < priced.payable || cashReceived > 1_000_000)) throw new HttpError(400, `Cash received is less than the bill total of ₹${priced.payable}`);
  await ensureTable();
  // Each shop has its own bill numbers (prefix-00001, -00002…), as its GST invoices must run in their own series.
  // Bills from before shops belong to the main shop and keep their numbers. If two counters save at the same
  // moment, the second one retries with the next number.
  for (let attempt = 0; attempt < 5; attempt++) {
    const last = await database().prepare("SELECT COALESCE(MAX(seq), 0) AS seq FROM store_bills").first<{ seq: number }>();
    const seq = (last?.seq ?? 0) + 1;
    const lastNo = await database().prepare(`SELECT COALESCE(MAX(COALESCE(json_extract(data, '$.number'), seq)), 0) AS n FROM store_bills WHERE COALESCE(json_extract(data, '$.shopId'), '${MAIN_SHOP_ID}') = ?`).bind(shop.id).first<{ n: number }>();
    const number = (lastNo?.n ?? 0) + 1;
    const bill: StoreBill = {
      id: `${shop.billPrefix}-${String(number).padStart(5, "0")}`, seq, number, shopId: shop.id,
      shop: { id: shop.id, name: shop.name, legalName: shop.legalName, gstin: shop.gstin, fssai: shop.fssai, address: shop.address, phone: shop.phone },
      createdAt: new Date().toISOString(), cashier: admin.name, cashierId: admin.id,
      customerName: text(input.customerName, 60) || undefined, customerPhone: phone || undefined,
      ...priced, paymentMethod: input.paymentMethod, status: "PAID",
      ...(cashReceived !== undefined ? { cashReceived, change: round2(cashReceived - priced.payable) } : {}),
    };
    try {
      await database().prepare("INSERT INTO store_bills (id, seq, data, created_at, status) VALUES (?, ?, ?, ?, ?)").bind(bill.id, seq, JSON.stringify(bill), bill.createdAt, bill.status).run();
      await logAudit(admin.name, "Store bill created", bill.id, `${shop.name} · ₹${bill.payable} · ${bill.paymentMethod} · ${bill.items} item${bill.items === 1 ? "" : "s"}${bill.lines.some((l) => l.custom) ? ` · custom: ${bill.lines.filter((l) => l.custom).map((l) => l.name).join(", ")}` : ""}`, admin.role);
      return bill;
    } catch (error) {
      if (!/UNIQUE|PRIMARY KEY|constraint/i.test(String((error as Error).message))) throw error;
    }
  }
  throw new HttpError(409, "Could not save the bill. Please try again.");
}

/** Store bills between two IST days (inclusive), newest first; optionally only one shop's. */
export async function listBills(from: string, to: string, shopId?: string): Promise<StoreBill[]> {
  await ensureTable();
  const { results } = await database().prepare(`SELECT data FROM store_bills WHERE date(created_at, '+${IST_OFFSET_MINUTES} minutes') BETWEEN ? AND ? ORDER BY seq DESC LIMIT 5000`).bind(from, to).all<{ data: string }>();
  const bills = results.map((r) => JSON.parse(r.data) as StoreBill);
  return shopId ? bills.filter((b) => (b.shopId ?? MAIN_SHOP_ID) === shopId) : bills;
}

/** Cancels a bill (kept for the record, marked VOID). Dev and super admins only. */
export async function voidBill(admin: AdminUser, id: string, reason: string): Promise<StoreBill> {
  if (admin.role !== "DEV_ADMIN" && admin.role !== "SUPER_ADMIN") throw new HttpError(403, "Only a dev or super admin can cancel a bill");
  const why = text(reason, 160);
  if (why.length < 3) throw new HttpError(400, "Please give a reason for cancelling the bill");
  await ensureTable();
  const row = await database().prepare("SELECT data FROM store_bills WHERE id = ?").bind(String(id)).first<{ data: string }>();
  if (!row) throw new HttpError(404, "Bill not found");
  const bill = JSON.parse(row.data) as StoreBill;
  if (bill.status === "VOID") throw new HttpError(409, "This bill is already cancelled");
  const next: StoreBill = { ...bill, status: "VOID", voidReason: why, voidedBy: admin.name, voidedAt: new Date().toISOString() };
  await database().prepare("UPDATE store_bills SET data = ?, status = ? WHERE id = ?").bind(JSON.stringify(next), next.status, next.id).run();
  await logAudit(admin.name, "Store bill cancelled", bill.id, `₹${bill.payable} · ${why}`, admin.role);
  return next;
}
