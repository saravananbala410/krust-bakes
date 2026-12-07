"use client";

import type { Branding, StoreBill, StoreSettings } from "./store-core";

/*
 * Prints a store bill on an 80 mm thermal receipt printer (72 mm printable width).
 * The receipt is laid out in a hidden iframe with its own @page size, so it never affects the
 * page's own print styles, and it works without opening a popup window.
 */

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const money = (n: number) => n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const PAYMENT_LABEL: Record<string, string> = { CASH: "Cash", UPI: "UPI", CARD: "Card" };

export function receiptHtml(bill: StoreBill, branding: Branding, settings: StoreSettings) {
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
    @page { size: 80mm 200mm; margin: 3mm 4mm; }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { width: 72mm; font: 11px/1.35 "Figtree", system-ui, "Segoe UI", Arial, sans-serif; color: #000; }
    .c { text-align: center; } .b { font-weight: 700; } .muted { color: #333; } .s { font-size: 10px; }
    h1 { font: 700 16px/1.2 Georgia, "Times New Roman", serif; }
    .hr { border-top: 1px dashed #000; margin: 6px 0; }
    .row { display: flex; justify-content: space-between; gap: 6px; }
    .item { margin: 3px 0; } .name { font-weight: 600; }
    .total { font-size: 15px; font-weight: 800; }
    table { width: 100%; border-collapse: collapse; font-size: 9.5px; } th, td { text-align: right; padding: 1px 0; } th:first-child, td:first-child { text-align: left; }
    @media screen { body { margin: 14px auto; } }
    .void { border: 2px solid #000; padding: 3px; margin: 4px 0; font-weight: 800; text-align: center; font-size: 13px; }
  </style></head><body>
    <div class="c"><h1>${esc(branding.storeName)}</h1>
      ${settings.legalName && settings.legalName !== branding.storeName ? `<div class="s">${esc(settings.legalName)}</div>` : ""}
      <div class="s">${esc(branding.address)}</div>
      ${branding.phone ? `<div class="s">Ph: ${esc(branding.phone)}</div>` : ""}
      ${settings.gstin ? `<div class="s b">GSTIN: ${esc(settings.gstin)}</div>` : ""}
      ${settings.fssai ? `<div class="s">FSSAI: ${esc(settings.fssai)}</div>` : ""}
      <div class="b" style="margin-top:4px">TAX INVOICE</div></div>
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
    ${gstRows ? `<div class="hr"></div><table><tr><th>GST</th><th>Taxable</th><th>CGST</th><th>SGST</th></tr>${gstRows}</table>
      <div class="row s" style="margin-top:2px"><span>Total GST (included)</span><span>${money(gstTotal)}</span></div>` : ""}
    <div class="hr"></div>
    <div class="c s">Prices include GST · ${esc(settings.placeOfSupply || "")}</div>
    <div class="c b" style="margin-top:4px">Thank you! Visit again.</div>
    <div class="c s">${esc(branding.email || "")}</div>
  </body></html>`;
}

/** Prints the bill through a hidden iframe. Resolves once the print dialog has been opened. */
export function printBill(bill: StoreBill, branding: Branding, settings: StoreSettings) {
  return new Promise<void>((resolve) => {
    const frame = document.createElement("iframe");
    frame.setAttribute("aria-hidden", "true");
    frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden";
    document.body.appendChild(frame);
    const doc = frame.contentDocument!;
    doc.open(); doc.write(receiptHtml(bill, branding, settings)); doc.close();
    const go = () => {
      // Size the page to the receipt itself (80 mm wide, as long as the content), so a thermal roll
      // prints it in one piece without a blank tail. CSS has no "auto" page height, hence measuring.
      const body = frame.contentDocument?.body;
      if (body && frame.contentDocument) {
        const heightMm = Math.ceil(body.scrollHeight * 0.2646) + 8;
        const style = frame.contentDocument.createElement("style");
        style.textContent = `@page { size: 80mm ${heightMm}mm; margin: 3mm 4mm; }`;
        frame.contentDocument.head.appendChild(style);
      }
      frame.contentWindow?.focus();
      frame.contentWindow?.print();
      resolve();
      setTimeout(() => frame.remove(), 60_000);
    };
    // Give fonts a moment to load so the first print looks right.
    (frame.contentDocument?.fonts?.ready ?? Promise.resolve()).then(() => setTimeout(go, 120), () => setTimeout(go, 120));
  });
}
