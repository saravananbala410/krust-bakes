"use client";

import type { BillShop, Branding, PrinterSettings, StoreBill, StoreSettings } from "./store-core";
import { qrDataUrl } from "./receipt-images";

/*
 * Prints a store bill on a thermal receipt printer: 80 mm paper (72 mm printable) or 58 mm (48 mm).
 * The receipt is laid out in a hidden iframe with its own @page size, so it never affects the
 * page's own print styles, and it works without opening a popup window.
 */

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const money = (n: number) => n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const PAYMENT_LABEL: Record<string, string> = { CASH: "Cash", UPI: "UPI", CARD: "Card" };

/** Paper width and whether this is a test print. */
export type PrintOptions = {
  paperWidth?: PrinterSettings["paperWidth"]; test?: boolean;
  /** Shop in the header; defaults to the store's Branding/Settings. */
  shop?: BillShop;
  /** Logo at the top (defaults to the store logo) and the website the bottom QR code points to. */
  logoUrl?: string; siteUrl?: string;
};
const paper = (o: PrintOptions) => (o.paperWidth === 58 ? { page: 58, body: 48, margin: 5, font: 10 } : { page: 80, body: 72, margin: 4, font: 11 });

/** A sample bill for the printer test page (not saved anywhere). */
export function testBill(shop?: BillShop): StoreBill {
  return { shop, shopId: shop?.id,
    id: "TEST", seq: 0, createdAt: new Date().toISOString(), cashier: "", cashierId: "", lines: [
      { productId: "t1", variantId: "t1", name: "Whole Wheat Bread", variantName: "500g", quantity: 1, unitPrice: 79, gstRate: 0, amount: 79 },
      { productId: "t2", variantId: "t2", name: "Anzac Cookies", variantName: "200g", quantity: 2, unitPrice: 130, gstRate: 5, amount: 260 },
    ], items: 3, subtotal: 339, discountType: "none", discountValue: 0, discount: 0, total: 339, roundOff: 0, payable: 339,
    gst: [{ rate: 0, taxable: 79, cgst: 0, sgst: 0 }, { rate: 5, taxable: 247.62, cgst: 6.19, sgst: 6.19 }], paymentMethod: "CASH", cashReceived: 500, change: 161, status: "PAID",
  };
}

export function receiptHtml(bill: StoreBill, branding: Branding, settings: StoreSettings, opts: PrintOptions = {}) {
  const pp = paper(opts);
  const shop = opts.shop ?? { name: branding.storeName, legalName: settings.legalName, gstin: settings.gstin, fssai: settings.fssai, address: branding.address, phone: branding.phone };
  const logo = opts.logoUrl ?? branding.logoUrl;
  const site = opts.siteUrl ?? (typeof window === "undefined" ? "" : window.location.origin);
  const at = new Date(bill.createdAt);
  const date = at.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
  const time = at.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" });
  const gstTotal = bill.gst.reduce((n, g) => n + g.cgst + g.sgst, 0);
  const rows = bill.lines.map((l) => `
    <div class="item"><div class="name">${esc(l.name)}${l.variantName ? ` <span class="muted">(${esc(l.variantName)})</span>` : ""}</div>
    <div class="row"><span class="muted">${l.quantity} × ${money(l.unitPrice)}${l.gstRate ? ` · GST ${l.gstRate}%` : ""}</span><span>${money(l.amount)}</span></div></div>`).join("");
  const gstRows = bill.gst.filter((g) => g.rate > 0).map((g) => `
    <tr><td>${g.rate}%</td><td>${money(g.taxable)}</td><td>${money(g.cgst)}</td><td>${money(g.sgst)}</td></tr>`).join("");
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(bill.id)}</title><style>
    @page { size: ${pp.page}mm 200mm; margin: 3mm ${pp.margin}mm; }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { width: ${pp.body}mm; font: ${pp.font}px/1.35 "Figtree", system-ui, "Segoe UI", Arial, sans-serif; color: #000; }
    .c { text-align: center; } .b { font-weight: 700; } .muted { color: #333; } .s { font-size: 10px; }
    h1 { font: 700 16px/1.2 Georgia, "Times New Roman", serif; }
    .hr { border-top: 1px dashed #000; margin: 6px 0; }
    .row { display: flex; justify-content: space-between; gap: 6px; }
    .item { margin: 3px 0; } .name { font-weight: 600; }
    .total { font-size: 15px; font-weight: 800; }
    table { width: 100%; border-collapse: collapse; font-size: 9.5px; } th, td { text-align: right; padding: 1px 0; } th:first-child, td:first-child { text-align: left; }
    @media screen { body { margin: 14px auto; } }
    .logo { display: block; width: ${pp.page === 58 ? 16 : 20}mm; height: auto; margin: 0 auto 3px; filter: grayscale(1) contrast(1.4); }
    .qr { display: block; width: ${pp.page === 58 ? 24 : 28}mm; height: auto; margin: 0 auto 2px; image-rendering: pixelated; }
    .void { border: 2px solid #000; padding: 3px; margin: 4px 0; font-weight: 800; text-align: center; font-size: 13px; }
  </style></head><body>
    <div class="c">${logo ? `<img class="logo" src="${esc(logo)}" alt="">` : ""}<h1>${esc(shop.name)}</h1>
      ${shop.legalName && shop.legalName !== shop.name ? `<div class="s">${esc(shop.legalName)}</div>` : ""}
      ${shop.address ? `<div class="s">${esc(shop.address)}</div>` : ""}
      ${shop.phone ? `<div class="s">Ph: ${esc(shop.phone)}</div>` : ""}
      ${shop.gstin ? `<div class="s b">GSTIN: ${esc(shop.gstin)}</div>` : ""}
      ${shop.fssai ? `<div class="s">FSSAI: ${esc(shop.fssai)}</div>` : ""}
      <div class="b" style="margin-top:4px">TAX INVOICE</div></div>
    ${opts.test ? `<div class="void">TEST PRINT · not a bill<br><span class="s">${pp.page} mm paper · ${esc(new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }))}</span></div>` : ""}
    ${bill.status === "VOID" ? `<div class="void">CANCELLED${bill.voidReason ? ` · ${esc(bill.voidReason)}` : ""}</div>` : ""}
    <div class="hr"></div>
    <div class="row"><span>Bill: <b>${esc(bill.id)}</b></span><span>${esc(date)}, ${esc(time)}</span></div>
    ${bill.customerName || bill.customerPhone ? `<div>Customer: ${esc(bill.customerName ?? "")}${bill.customerPhone ? ` · ${esc(bill.customerPhone)}` : ""}</div>` : ""}
    <div class="hr"></div>
    ${rows}
    <div class="hr"></div>
    <div class="row"><span>Items</span><span>${bill.items}</span></div>
    <div class="row"><span>Subtotal</span><span>${money(bill.subtotal)}</span></div>
    ${bill.discount > 0 ? `<div class="row"><span>Discount${bill.discountType === "percent" ? ` (${bill.discountValue}%)` : ""}</span><span>-${money(bill.discount)}</span></div>` : ""}
    ${bill.roundOff ? `<div class="row"><span>Round off</span><span>${bill.roundOff > 0 ? "+" : ""}${money(bill.roundOff)}</span></div>` : ""}
    <div class="hr"></div>
    <div class="row total"><span>TOTAL</span><span>Rs. ${money(bill.payable)}</span></div>
    <div class="row"><span>Paid by</span><span class="b">${esc(PAYMENT_LABEL[bill.paymentMethod] ?? bill.paymentMethod)}</span></div>
    ${bill.cashReceived ? `<div class="row"><span>Cash received</span><span>${money(bill.cashReceived)}</span></div><div class="row"><span>Change</span><span class="b">${money(bill.change ?? 0)}</span></div>` : ""}
    ${gstRows ? `<div class="hr"></div><table><tr><th>GST</th><th>Taxable</th><th>CGST</th><th>SGST</th></tr>${gstRows}</table>
      <div class="row s" style="margin-top:2px"><span>Total GST (included)</span><span>${money(gstTotal)}</span></div>` : ""}
    <div class="hr"></div>
    <div class="c s">Prices include GST · ${esc(settings.placeOfSupply || "")}</div>
    <div class="c b" style="margin-top:4px">Thank you! Visit again.</div>
    ${site ? `<div class="c" style="margin-top:6px"><img class="qr" src="${qrDataUrl(site, 4)}" alt=""><div class="s">Scan to order online</div><div class="s b">${esc(site.replace(/^https?:\/\//, "").replace(/\/$/, ""))}</div></div>` : ""}
    <div class="c s">${esc(branding.email || "")}</div>
  </body></html>`;
}

/** Prints the bill through a hidden iframe. Resolves once the print dialog has been opened. */
export function printBill(bill: StoreBill, branding: Branding, settings: StoreSettings, opts: PrintOptions = {}) {
  return new Promise<void>((resolve) => {
    const frame = document.createElement("iframe");
    frame.setAttribute("aria-hidden", "true");
    frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden";
    document.body.appendChild(frame);
    const doc = frame.contentDocument!;
    doc.open(); doc.write(receiptHtml(bill, branding, settings, opts)); doc.close();
    const go = () => {
      // Size the page to the receipt itself (80 mm wide, as long as the content), so a thermal roll
      // prints it in one piece without a blank tail. CSS has no "auto" page height, hence measuring.
      const body = frame.contentDocument?.body;
      if (body && frame.contentDocument) {
        const heightMm = Math.ceil(body.scrollHeight * 0.2646) + 8;
        const style = frame.contentDocument.createElement("style");
        const pp = paper(opts);
        style.textContent = `@page { size: ${pp.page}mm ${heightMm}mm; margin: 3mm ${pp.margin}mm; }`;
        frame.contentDocument.head.appendChild(style);
      }
      frame.contentWindow?.focus();
      frame.contentWindow?.print();
      resolve();
      setTimeout(() => frame.remove(), 60_000);
    };
    // Wait for the logo, QR code and fonts so the first print looks right (at most 3 s).
    const images = [...(frame.contentDocument?.images ?? [])].map((img) => (img.complete ? Promise.resolve() : new Promise<void>((r) => { img.onload = img.onerror = () => r(); })));
    const ready = Promise.all([frame.contentDocument?.fonts?.ready ?? Promise.resolve(), ...images]);
    Promise.race([ready, new Promise((r) => setTimeout(r, 3000))]).then(() => setTimeout(go, 120), () => setTimeout(go, 120));
  });
}
