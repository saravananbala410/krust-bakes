"use client";

import type { BillShop, Branding, StoreBill, StoreSettings } from "./store-core";
import { rasterToEscPos, type Raster } from "./receipt-images";

/*
 * Turns a store bill into ESC/POS bytes for thermal receipt printers (Xprinter / Retsol and most
 * others). Font A on 80 mm paper fits 48 characters a line, on 58 mm 32.
 */

const ESC = 0x1b, GS = 0x1d, LF = 0x0a;
const PAYMENT_LABEL: Record<string, string> = { CASH: "Cash", UPI: "UPI", CARD: "Card" };

/** The printer's default code page is plain ASCII-compatible; swap symbols it can't print. */
function ascii(s: string) {
  return s.replace(/₹/g, "Rs.").replace(/[–—]/g, "-").replace(/½/g, "1/2").replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/×/g, "x").replace(/·/g, "-")
    .normalize("NFKD").replace(/[^\x20-\x7e]/g, "");
}
const money = (n: number) => n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

class Receipt {
  private bytes: number[] = [];
  constructor(readonly width: number) {}
  raw(...b: number[]) { this.bytes.push(...b); return this; }
  text(s: string) { for (const ch of ascii(s)) this.bytes.push(ch.charCodeAt(0)); return this; }
  line(s = "") { return this.text(s).raw(LF); }
  align(a: "left" | "center" | "right") { return this.raw(ESC, 0x61, a === "left" ? 0 : a === "center" ? 1 : 2); }
  bold(on: boolean) { return this.raw(ESC, 0x45, on ? 1 : 0); }
  size(big: boolean) { return this.raw(GS, 0x21, big ? 0x11 : 0x00); }
  rule() { return this.line("-".repeat(this.width)); }
  /** Left text and right text on one line; long left text wraps above. */
  row(left: string, right: string) {
    const l = ascii(left), r = ascii(right), room = this.width - r.length - 1;
    const words = l.split(" "); const lines: string[] = []; let cur = "";
    for (const w of words) { if ((cur ? cur.length + 1 : 0) + w.length > room && cur) { lines.push(cur); cur = w; } else cur = cur ? `${cur} ${w}` : w; }
    lines.push(cur);
    lines.slice(0, -1).forEach((x) => this.line(x));
    const last = lines[lines.length - 1].slice(0, room);
    return this.line(last + " ".repeat(Math.max(1, this.width - last.length - r.length)) + r);
  }
  /** Word-wraps to the line width (half of it for double-width text). */
  wrap(s: string, double = false) {
    const width = double ? Math.floor(this.width / 2) : this.width;
    let cur = "";
    for (const w of ascii(s).split(" ")) { if (cur && cur.length + 1 + w.length > width) { this.line(cur); cur = w; } else cur = cur ? `${cur} ${w}` : w; }
    if (cur) this.line(cur);
    return this;
  }
  done() { return Uint8Array.from(this.bytes); }
}

export type EscPosOptions = {
  paperWidth?: 80 | 58; test?: boolean;
  /** Shop printed in the header (name, GSTIN, address…); defaults to the store's Branding/Settings. */
  shop?: BillShop;
  /** Logo bitmap printed at the top and website QR bitmap at the bottom (see receipt-images.ts). */
  logo?: Raster | null; qr?: Raster | null; siteUrl?: string;
};

export function receiptEscPos(bill: StoreBill, branding: Branding, settings: StoreSettings, opts: EscPosOptions = {}) {
  const r = new Receipt(opts.paperWidth === 58 ? 32 : 48);
  const at = new Date(bill.createdAt);
  const when = `${at.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" })}, ${at.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" })}`;
  const shop = opts.shop ?? { name: branding.storeName, legalName: settings.legalName, gstin: settings.gstin, fssai: settings.fssai, address: branding.address, phone: branding.phone };
  r.raw(ESC, 0x40); // reset
  r.align("center");
  if (opts.logo) r.raw(...rasterToEscPos(opts.logo)).raw(LF);
  r.bold(true).size(true).wrap(shop.name, true).size(false).bold(false);
  if (shop.legalName && shop.legalName !== shop.name) r.wrap(shop.legalName);
  if (shop.address) r.wrap(shop.address);
  if (shop.phone) r.wrap(`Ph: ${shop.phone}`);
  if (shop.gstin) r.bold(true).line(`GSTIN: ${shop.gstin}`).bold(false);
  if (shop.fssai) r.line(`FSSAI: ${shop.fssai}`);
  r.bold(true).line("TAX INVOICE").bold(false);
  if (opts.test) r.bold(true).wrap("*** TEST PRINT - NOT A BILL ***").bold(false);
  if (bill.status === "VOID") r.bold(true).wrap(`*** CANCELLED${bill.voidReason ? `: ${bill.voidReason}` : ""} ***`).bold(false);
  r.align("left").rule();
  r.row(`Bill: ${bill.id}`, when);
  if (bill.customerName || bill.customerPhone) r.wrap(`Customer: ${bill.customerName ?? ""}${bill.customerPhone ? ` ${bill.customerPhone}` : ""}`);
  r.rule();
  for (const l of bill.lines) {
    r.bold(true).wrap(`${l.name}${l.variantName ? ` (${l.variantName})` : ""}`).bold(false);
    r.row(`  ${l.quantity} x ${money(l.unitPrice)}${l.gstRate ? `  GST ${l.gstRate}%` : ""}`, money(l.amount));
  }
  r.rule();
  r.row("Items", String(bill.items));
  r.row("Subtotal", money(bill.subtotal));
  if (bill.discount > 0) r.row(`Discount${bill.discountType === "percent" ? ` (${bill.discountValue}%)` : ""}`, `-${money(bill.discount)}`);
  if (bill.roundOff) r.row("Round off", `${bill.roundOff > 0 ? "+" : ""}${money(bill.roundOff)}`);
  r.rule();
  r.bold(true).raw(GS, 0x21, 0x01).row("TOTAL", `Rs. ${money(bill.payable)}`).raw(GS, 0x21, 0x00).bold(false);
  r.row("Paid by", PAYMENT_LABEL[bill.paymentMethod] ?? bill.paymentMethod);
  if (bill.cashReceived) { r.row("Cash received", money(bill.cashReceived)); r.bold(true).row("Change", money(bill.change ?? 0)).bold(false); }
  const taxed = bill.gst.filter((g) => g.rate > 0);
  if (taxed.length) {
    r.rule();
    for (const g of taxed) r.row(`GST ${g.rate}% on ${money(g.taxable)}`, `C ${money(g.cgst)} S ${money(g.sgst)}`);
    r.row("Total GST (included)", money(bill.gst.reduce((n, g) => n + g.cgst + g.sgst, 0)));
  }
  r.rule().align("center").wrap(`Prices include GST${settings.placeOfSupply ? ` - ${settings.placeOfSupply}` : ""}`);
  r.bold(true).line("Thank you! Visit again.").bold(false);
  if (opts.qr) {
    r.raw(LF).raw(...rasterToEscPos(opts.qr));
    r.line("Scan to order online");
    if (opts.siteUrl) r.bold(true).wrap(opts.siteUrl.replace(/^https?:\/\//, "").replace(/\/$/, "")).bold(false);
  }
  if (branding.email) r.wrap(branding.email);
  r.raw(ESC, 0x64, 4); // feed 4 lines past the cutter
  r.raw(GS, 0x56, 0x42, 0x00); // partial cut (ignored by printers without a cutter)
  return r.done();
}

/** The receipt as plain text (control codes removed), for previews and checks. */
export function escPosToText(bytes: Uint8Array) {
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    if (b === GS && bytes[i + 1] === 0x76) { // raster image: GS v 0 m xL xH yL yH data
      const w = bytes[i + 4] | (bytes[i + 5] << 8), h = bytes[i + 6] | (bytes[i + 7] << 8);
      out += `[image ${w * 8}x${h} dots]\n`; i += 7 + w * h; continue;
    }
    if (b === ESC || b === GS) { const cmd = bytes[i + 1]; i += cmd === 0x40 ? 1 : cmd === 0x56 ? 3 : 2; continue; }
    out += b === LF ? "\n" : String.fromCharCode(b);
  }
  return out;
}
