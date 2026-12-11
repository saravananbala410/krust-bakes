"use client";

import { useSyncExternalStore } from "react";
import { printBill, type PrintOptions } from "./bill-print";
import { receiptEscPos } from "./escpos";
import { rasterFromImage, rasterFromQr } from "./receipt-images";
import type { Branding, PrinterConnection, StoreBill, StoreSettings } from "./store-core";

/*
 * Direct USB printing from Chrome (Android tablet or desktop) with WebUSB: the receipt printer is
 * paired once ("Connect printer"); after that receipts go straight to it as ESC/POS, with no print
 * window. When no printer is connected, printing falls back to the browser's print window.
 */

// Minimal WebUSB types (not in TypeScript's DOM library).
type UsbEndpoint = { endpointNumber: number; direction: "in" | "out"; type: string };
type UsbAlternate = { interfaceClass: number; endpoints: UsbEndpoint[] };
type UsbInterface = { interfaceNumber: number; alternate: UsbAlternate; alternates: UsbAlternate[]; claimed: boolean };
type UsbDevice = {
  productName?: string; manufacturerName?: string; vendorId: number; productId: number; opened: boolean;
  configuration: { interfaces: UsbInterface[] } | null;
  open(): Promise<void>; close(): Promise<void>; selectConfiguration(n: number): Promise<void>;
  claimInterface(n: number): Promise<void>; transferOut(endpoint: number, data: BufferSource): Promise<{ status: string }>; forget?(): Promise<void>;
};
type Usb = { getDevices(): Promise<UsbDevice[]>; requestDevice(o: { filters: object[] }): Promise<UsbDevice>; addEventListener(t: string, f: (e: { device: UsbDevice }) => void): void };
const usb = (): Usb | undefined => (typeof navigator === "undefined" ? undefined : (navigator as unknown as { usb?: Usb }).usb);

type State = { supported: boolean; status: "idle" | "connecting" | "ready" | "error"; name: string; error: string };
let state: State = { supported: false, status: "idle", name: "", error: "" };
let device: UsbDevice | null = null;
let endpoint = 0;
const listeners = new Set<() => void>();
const set = (patch: Partial<State>) => { state = { ...state, ...patch }; listeners.forEach((l) => l()); };

async function prepare(d: UsbDevice) {
  set({ status: "connecting", error: "" });
  if (!d.opened) await d.open();
  if (!d.configuration) await d.selectConfiguration(1);
  // A printer exposes a bulk OUT endpoint; prefer the printer-class interface (7) when there is one.
  const interfaces = d.configuration?.interfaces ?? [];
  const pick = interfaces.find((i) => i.alternate.interfaceClass === 7 && i.alternate.endpoints.some((e) => e.direction === "out" && e.type === "bulk"))
    ?? interfaces.find((i) => i.alternate.endpoints.some((e) => e.direction === "out" && e.type === "bulk"));
  if (!pick) throw new Error("This USB device doesn't look like a receipt printer");
  if (!pick.claimed) await d.claimInterface(pick.interfaceNumber);
  endpoint = pick.alternate.endpoints.find((e) => e.direction === "out" && e.type === "bulk")!.endpointNumber;
  device = d;
  set({ status: "ready", name: [d.manufacturerName, d.productName].filter(Boolean).join(" ") || "USB printer" });
}

let started = false;
/** Reconnects to a printer this browser was already allowed to use (no prompt). */
function start() {
  if (started || typeof window === "undefined") return;
  started = true;
  const u = usb();
  set({ supported: !!u });
  if (!u) return;
  u.addEventListener("disconnect", (e) => { if (e.device === device) { device = null; set({ status: "idle", name: "" }); } });
  u.addEventListener("connect", (e) => { if (!device) void prepare(e.device).catch((err: Error) => set({ status: "error", error: err.message })); });
  void u.getDevices().then((list) => { if (list[0] && !device) return prepare(list[0]); }).catch((err: Error) => set({ status: "error", error: err.message }));
}

export function useUsbPrinter() {
  return useSyncExternalStore((l) => { start(); listeners.add(l); return () => listeners.delete(l); }, () => state, () => state);
}

/** Asks the browser for the printer (shows Chrome's device picker). Call from a button click. */
export async function connectUsbPrinter() {
  const u = usb();
  if (!u) throw new Error("This browser can't connect to USB printers. Use Chrome on the tablet.");
  try {
    const d = await u.requestDevice({ filters: [] });
    await prepare(d);
  } catch (err) {
    const msg = (err as Error).message;
    if (/No device selected/i.test(msg)) { set({ status: device ? "ready" : "idle" }); return; }
    set({ status: "error", error: /Access denied|claim/i.test(msg) ? "The printer is busy or blocked. Unplug it, plug it back in and try again." : msg });
    throw err;
  }
}

export async function disconnectUsbPrinter() {
  const d = device;
  device = null;
  set({ status: "idle", name: "" });
  try { await d?.forget?.(); } catch { /* ignore */ }
  try { await d?.close(); } catch { /* ignore */ }
}

async function sendUsb(bytes: Uint8Array) {
  if (!device) throw new Error("Printer not connected");
  for (let i = 0; i < bytes.length; i += 4096) {
    const r = await device.transferOut(endpoint, bytes.slice(i, i + 4096));
    if (r.status !== "ok") throw new Error("The printer didn't accept the receipt");
  }
}

/** Raised when direct printing is chosen but the printer isn't connected (no PDF/print window fallback). */
export class PrinterNotConnectedError extends Error {
  constructor() { super("Printer not connected. Tap Connect printer, then Print again."); this.name = "PrinterNotConnectedError"; }
}

/** Hands ESC/POS bytes to the RawBT app, which prints them over Bluetooth without a print window. */
function sendRawBt(bytes: Uint8Array) {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  // If RawBT isn't installed, Chrome opens its Play Store page instead.
  window.location.href = `intent:base64,${btoa(bin)}#Intent;scheme=rawbt;package=ru.a402d.rawbtprinter;end;`;
}

export type PrintVia = PrinterConnection;

/**
 * Prints a receipt the way the dev admin set up the printer:
 *  - "rawbt": Bluetooth through the RawBT app (Android), no print window.
 *  - "usb": USB cable straight from Chrome; if the printer isn't connected it throws
 *    PrinterNotConnectedError instead of opening the print/PDF window.
 *  - "browser": the browser's print window.
 */
export async function printReceipt(bill: StoreBill, branding: Branding, settings: StoreSettings, opts: PrintOptions & { connection?: PrinterConnection } = {}): Promise<PrintVia> {
  const via = opts.connection ?? "usb";
  if (via === "browser") { await printBill(bill, branding, settings, opts); return "browser"; }
  // Logo at the top and the website QR code at the bottom, as printer bitmaps.
  const narrow = opts.paperWidth === 58;
  const siteUrl = opts.siteUrl ?? window.location.origin;
  const logoUrl = opts.logoUrl ?? branding.logoUrl;
  const logo = logoUrl ? await rasterFromImage(new URL(logoUrl, window.location.origin).href, narrow ? 128 : 160) : null;
  const qr = siteUrl ? rasterFromQr(siteUrl, narrow ? 5 : 6) : null;
  const bytes = receiptEscPos(bill, branding, settings, { ...opts, logo, qr, siteUrl });
  if (via === "rawbt") { sendRawBt(bytes); return "rawbt"; }
  if (!device || state.status !== "ready") throw new PrinterNotConnectedError();
  try {
    await sendUsb(bytes);
    return "usb";
  } catch (err) {
    set({ status: "error", error: (err as Error).message });
    throw new PrinterNotConnectedError();
  }
}

/** Opens the browser's print window for a receipt (the manual fallback the cashier can choose). */
export function printInBrowser(bill: StoreBill, branding: Branding, settings: StoreSettings, opts: PrintOptions = {}) {
  return printBill(bill, branding, settings, opts);
}
