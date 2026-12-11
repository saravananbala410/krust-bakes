"use client";

import Link from "next/link";
import { ArrowLeft, Banknote, Bluetooth, Eye, CreditCard, FileText, LogOut, Minus, PackagePlus, PauseCircle, Percent, Plus, Printer, ReceiptText, Search, Smartphone, Trash2, UserRound, X } from "lucide-react";
import { type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { useAppStore } from "@/lib/app-store";
import { receiptHtml, testBill } from "@/lib/bill-print";
import { connectUsbPrinter, disconnectUsbPrinter, PrinterNotConnectedError, printInBrowser, printReceipt, useUsbPrinter } from "@/lib/usb-printer";
import { formatInr } from "@/lib/gst";
import { BILLING_ROLES, billingShops, galleryOf, sellableCatalog, shopOfBill, type BillPayment, type BillShop, type Shop, type StoreBill } from "@/lib/store-core";
import type { Product } from "@/lib/types";

/*
 * Store billing counter (/billing): pick products from the website catalogue, set quantities,
 * discount and payment mode, then save and print an 80 mm receipt. Bills are saved on the server
 * (apart from online orders), which re-checks every price.
 */

type Line = { key: string; productId: string; variantId: string; name: string; variantName: string; unitPrice: number; gstRate: number; quantity: number; custom?: { name: string; price: number; gstRate: number } };
const PAYMENTS: Array<[BillPayment, string, typeof Banknote]> = [["CASH", "Cash", Banknote], ["UPI", "UPI", Smartphone], ["CARD", "Card", CreditCard]];
const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const istToday = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
const shiftDay = (day: string, n: number) => { const d = new Date(`${day}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

/** Mirrors the server's maths so the counter shows the same total the bill will have. */
function totals(lines: Line[], discountType: "none" | "amount" | "percent", discountValue: number) {
  const subtotal = round2(lines.reduce((n, l) => n + l.unitPrice * l.quantity, 0));
  const discount = round2(Math.min(subtotal, discountType === "percent" ? (subtotal * Math.min(100, discountValue)) / 100 : discountType === "amount" ? discountValue : 0));
  const total = round2(subtotal - discount);
  const factor = subtotal ? total / subtotal : 0;
  const gst = round2(lines.reduce((n, l) => { const net = l.unitPrice * l.quantity * factor; return n + (net - net / (1 + l.gstRate / 100)); }, 0));
  const payable = Math.round(total);
  return { subtotal, discount, total, gst, payable, roundOff: round2(payable - total), items: lines.reduce((n, l) => n + l.quantity, 0) };
}

/** `shopId` comes from /billing/<shop>; without it, a shop picker shows when there is more than one shop. */
export function BillingCounter({ shopId }: { shopId?: string } = {}) {
  const { me, loaded, refresh, logout } = useAppStore();
  useEffect(() => { void refresh(); }, [refresh]);
  if (!loaded) return <main className="grid min-h-screen place-items-center bg-cream"><div className="h-12 w-12 animate-spin rounded-full border-4 border-petal border-t-krust" /></main>;
  if (!me) return <BillingLogin />;
  if (!BILLING_ROLES.includes(me.role)) return <main className="grid min-h-screen place-items-center bg-cream p-6"><div className="max-w-sm rounded-3xl border-2 border-krust bg-white p-8 text-center"><ReceiptText className="mx-auto text-krust" /><p className="mt-3 font-display text-2xl">No billing access</p><p className="mt-2 text-sm text-cocoa">Your account ({me.name}) can&apos;t use the billing counter. Ask the dev admin for a Billing staff account.</p><button onClick={() => void logout()} className="action mx-auto mt-5">Sign out</button></div></main>;
  return <ShopRoute shopId={shopId} meId={me.id} />;
}

function ShopRoute({ shopId, meId }: { shopId?: string; meId: string }) {
  const config = useAppStore((s) => s.config);
  const shops = billingShops(config);
  const shop = shopId ? shops.find((s) => s.id === shopId) : shops.length === 1 ? shops[0] : undefined;
  if (shop) return <CounterScreen key={`${meId}-${shop.id}`} shop={shop} multiShop={shops.length > 1} />;
  return <main className="min-h-screen bg-cream p-5">
    <div className="mx-auto max-w-3xl pt-10">
      <img src={config.branding.logoUrl} alt="" className="h-14 w-14 rounded-2xl object-contain" />
      <h1 className="mt-4 text-3xl">Choose your shop</h1>
      <p className="mt-1 text-sm text-cocoa">{shopId ? "That shop isn't available. " : ""}Pick the shop this counter bills for. Bookmark its page (or add it to the home screen) so the counter opens straight to it.</p>
      <div className="mt-6 grid gap-3 sm:grid-cols-2">{shops.map((s) => <Link key={s.id} href={`/billing/${s.id}`} className="lift block rounded-3xl border-2 border-petal bg-white p-5 hover:border-krust">
        <p className="font-display text-2xl">{s.name}</p>
        {s.address && <p className="mt-1 text-xs text-cocoa">{s.address}</p>}
        <p className="mt-3 flex flex-wrap gap-2 text-[11px] font-bold"><span className="badge bg-blush text-krust">Bills {s.billPrefix}-00001…</span>{s.gstin && <span className="badge bg-cream text-cocoa">GSTIN {s.gstin}</span>}</p>
      </Link>)}</div>
    </div>
  </main>;
}

const billShop = (s: Shop): BillShop => ({ id: s.id, name: s.name, legalName: s.legalName, gstin: s.gstin, fssai: s.fssai, address: s.address, phone: s.phone });

function BillingLogin() {
  const login = useAppStore((s) => s.login);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    setBusy(true); setError("");
    const message = await login(String(data.get("username") ?? ""), String(data.get("password") ?? ""));
    setBusy(false);
    if (message) setError(message);
  };
  return <main className="grid min-h-screen place-items-center bg-cream p-5">
    <form onSubmit={submit} className="w-full max-w-sm rounded-3xl border-2 border-krust bg-white p-7 shadow-xl">
      <span className="grid h-12 w-12 place-items-center rounded-2xl bg-krust text-white"><ReceiptText size={22} /></span>
      <h1 className="mt-4 text-3xl">Billing counter</h1>
      <p className="mt-1 text-sm text-cocoa">Sign in with your staff account to make store bills.</p>
      <label className="mt-6 block"><span className="label">User ID</span><input name="username" required autoComplete="username" autoFocus className="input" /></label>
      <label className="mt-3 block"><span className="label">Password</span><input name="password" type="password" required autoComplete="current-password" className="input" /></label>
      {error && <p role="alert" className="mt-3 rounded-xl bg-blush px-3 py-2 text-xs font-bold text-krust-deep">{error}</p>}
      <button disabled={busy} className="action mt-5 h-12 w-full justify-center text-sm disabled:opacity-60">{busy ? "Signing in…" : "Sign in"}</button>
    </form>
  </main>;
}

type Held = { id: string; at: string; lines: Line[]; discountType: "amount" | "percent"; discountValue: string; payment: BillPayment; customerName: string; customerPhone: string };
/** Held bills are kept per shop on this device. */
const heldKey = (shopId: string) => `krust-held-bills-${shopId}`;
const readHeld = (shopId: string): Held[] => { try { return JSON.parse(localStorage.getItem(heldKey(shopId)) ?? "[]") as Held[]; } catch { return []; } };
const writeHeld = (shopId: string, list: Held[]) => { try { localStorage.setItem(heldKey(shopId), JSON.stringify(list)); } catch { /* storage blocked */ } };
const QUICK_PERCENT = [5, 10, 15, 20, 25];
/** Short unique id for held bills and custom lines. */
const newId = (prefix: string) => `${prefix}${Date.now().toString(36).toUpperCase()}${Math.random().toString(36).slice(2, 5)}`;

function CounterScreen({ shop, multiShop }: { shop: Shop; multiShop: boolean }) {
  const { config, me, logout } = useAppStore();
  const print = useReceiptPrinter();
  const products = useMemo(() => sellableCatalog(config).filter((p) => p.active !== false), [config]);
  const categories = useMemo(() => [...new Set(products.map((p) => p.category))], [products]);
  const gstRates = config.settings.gstRates;
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("All");
  const [lines, setLines] = useState<Line[]>([]);
  const [discountType, setDiscountType] = useState<"amount" | "percent">("percent");
  const [discountValue, setDiscountValue] = useState("");
  const [payment, setPayment] = useState<BillPayment>("CASH");
  const [cashReceived, setCashReceived] = useState("");
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [customerOpen, setCustomerOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [lastBill, setLastBill] = useState<StoreBill | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [customOpen, setCustomOpen] = useState(false);
  const [heldOpen, setHeldOpen] = useState(false);
  const [held, setHeld] = useState<Held[]>(() => (typeof window === "undefined" ? [] : readHeld(shop.id)));
  const [today, setToday] = useState<{ bills: number; sales: number } | null>(null);
  const [todayKey, setTodayKey] = useState(0);
  const searchRef = useRef<HTMLInputElement>(null);
  const billRef = useRef<HTMLDivElement>(null);
  const discountNumber = Math.max(0, Number(discountValue) || 0);
  const t = totals(lines, discountValue ? discountType : "none", discountNumber);
  const cash = Number(cashReceived) || 0;
  const cashShort = payment === "CASH" && cash > 0 && cash < t.payable;

  // Today's bills and sales, shown in the header; refreshed after every save.
  useEffect(() => {
    let alive = true;
    const day = istToday();
    fetch(`/api/bills?from=${day}&to=${day}&shop=${encodeURIComponent(shop.id)}`, { cache: "no-store", credentials: "same-origin" })
      .then((r) => r.json()).then((b: { bills?: StoreBill[] }) => { if (!alive || !b.bills) return; const paid = b.bills.filter((x) => x.status === "PAID"); setToday({ bills: paid.length, sales: paid.reduce((n, x) => n + x.payable, 0) }); })
      .catch(() => undefined);
    return () => { alive = false; };
  }, [todayKey, shop.id]);

  const shown = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    return products.filter((p) => (category === "All" || p.category === category) && words.every((w) => `${p.name} ${p.category}`.toLowerCase().includes(w)));
  }, [products, query, category]);

  const add = useCallback((p: Product, variantId: string) => {
    const v = p.variants.find((x) => x.id === variantId);
    if (!v) return;
    const key = `${p.id}:${v.id}`;
    setLines((list) => list.some((l) => l.key === key) ? list.map((l) => (l.key === key ? { ...l, quantity: Math.min(999, l.quantity + 1) } : l)) : [...list, { key, productId: p.id, variantId: v.id, name: p.name, variantName: v.name, unitPrice: v.price, gstRate: p.gstRate, quantity: 1 }]);
  }, []);
  const setQty = (key: string, q: number) => setLines((list) => (q <= 0 ? list.filter((l) => l.key !== key) : list.map((l) => (l.key === key ? { ...l, quantity: Math.min(999, Math.floor(q)) } : l))));
  const reset = () => { setLines([]); setDiscountValue(""); setPayment("CASH"); setCashReceived(""); setCustomerName(""); setCustomerPhone(""); setCustomerOpen(false); };

  function hold() {
    if (!lines.length) return;
    const next = [{ id: newId("H"), at: new Date().toISOString(), lines, discountType, discountValue, payment, customerName, customerPhone }, ...held].slice(0, 20);
    setHeld(next); writeHeld(shop.id, next); reset();
    toast.success("Bill put on hold. Resume it from Held bills.");
    searchRef.current?.focus();
  }
  function resume(h: Held) {
    if (lines.length && !window.confirm("Replace the current bill with the held one? The current bill will be put on hold.")) return;
    const rest = held.filter((x) => x.id !== h.id);
    const next = lines.length ? [{ id: newId("H"), at: new Date().toISOString(), lines, discountType, discountValue, payment, customerName, customerPhone }, ...rest] : rest;
    setLines(h.lines); setDiscountType(h.discountType); setDiscountValue(h.discountValue); setPayment(h.payment); setCustomerName(h.customerName); setCustomerPhone(h.customerPhone); setCustomerOpen(!!(h.customerName || h.customerPhone)); setCashReceived("");
    setHeld(next); writeHeld(shop.id, next); setHeldOpen(false);
  }
  function dropHeld(id: string) { const next = held.filter((x) => x.id !== id); setHeld(next); writeHeld(shop.id, next); }

  async function save() {
    if (!lines.length || saving) return;
    if (cashShort) { toast.error(`Cash received is less than ${formatInr(t.payable)}`); return; }
    setSaving(true);
    try {
      const body = {
        lines: lines.map((l) => (l.custom ? { productId: "custom", variantId: l.key, quantity: l.quantity, custom: l.custom } : { productId: l.productId, variantId: l.variantId, quantity: l.quantity })),
        discountType: discountValue ? discountType : "none", discountValue: discountNumber, paymentMethod: payment, customerName, customerPhone, shopId: shop.id,
        cashReceived: payment === "CASH" && cash > 0 ? cash : undefined,
      };
      const r = await fetch("/api/bills", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const res = await r.json();
      if (!r.ok) throw new Error(res.error ?? "Could not save the bill");
      const bill = res.bill as StoreBill;
      setLastBill(bill); reset(); setTodayKey((k) => k + 1);
      toast.success(`Bill ${bill.id} saved · ${formatInr(bill.payable)}${bill.change ? ` · change ${formatInr(bill.change)}` : ""}`);
      await print(bill);
      searchRef.current?.focus();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  // Keyboard: "/" search · Enter adds the top match · F2 custom item · F9 or Ctrl+Enter save & print · Esc clears search.
  const saveRef = useRef(save);
  useEffect(() => { saveRef.current = save; });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement)?.closest?.("input, textarea, select");
      if (e.key === "/" && !typing) { e.preventDefault(); searchRef.current?.focus(); }
      else if (e.key === "F2") { e.preventDefault(); setCustomOpen(true); }
      else if (e.key === "F9" || (e.key === "Enter" && (e.ctrlKey || e.metaKey))) { e.preventDefault(); void saveRef.current(); }
      else if (e.key === "Escape" && document.activeElement === searchRef.current) setQuery("");
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);

  const qtyIn = (key: string) => lines.find((l) => l.key === key)?.quantity ?? 0;
  const canAdmin = me?.role === "DEV_ADMIN" || me?.role === "SUPER_ADMIN";
  const cashChips = [...new Set([t.payable, Math.ceil(t.payable / 50) * 50, Math.ceil(t.payable / 100) * 100, Math.ceil(t.payable / 500) * 500, 2000].filter((n) => n >= t.payable && n > 0))].slice(0, 4);

  return <main className="min-h-screen bg-cream pb-24 text-ink lg:pb-0">
    <header className="sticky top-0 z-30 border-b border-petal bg-white/95 backdrop-blur">
      <div className="mx-auto flex h-16 max-w-[1600px] items-center gap-2 px-3 sm:gap-3 sm:px-5">
        <img src={config.branding.logoUrl} alt="" className="h-10 w-10 shrink-0 rounded-xl object-contain" />
        <div className="min-w-0 flex-1"><p className="truncate font-display text-lg leading-tight sm:text-xl">{shop.name}</p><p className="truncate text-[11px] font-semibold text-cocoa">Billing counter{multiShop && <> · <Link href="/billing" className="underline hover:text-krust">Switch shop</Link></>}{today && <> · Today: <b className="text-ink">{today.bills} bill{today.bills === 1 ? "" : "s"} · {formatInr(today.sales)}</b></>}</p></div>
        <PrinterChip shop={billShop(shop)} />
        <button onClick={() => setHeldOpen(true)} className="relative flex h-10 items-center gap-1.5 rounded-full border border-petal bg-white px-3 text-xs font-bold hover:border-krust hover:text-krust"><PauseCircle size={15} /><span className="hidden sm:inline">Held</span>{held.length > 0 && <span className="grid h-5 min-w-5 place-items-center rounded-full bg-krust px-1 text-[10px] text-white">{held.length}</span>}</button>
        <button onClick={() => setHistoryOpen(true)} className="flex h-10 items-center gap-1.5 rounded-full border border-petal bg-white px-3 text-xs font-bold hover:border-krust hover:text-krust"><FileText size={15} /><span className="hidden sm:inline">Today&apos;s bills</span></button>
        {canAdmin && <Link href="/admin" className="hidden h-10 items-center gap-1.5 rounded-full border border-petal bg-white px-3 text-xs font-bold hover:border-krust hover:text-krust md:flex"><ArrowLeft size={14} /> Admin</Link>}
        <button onClick={() => void logout()} aria-label="Sign out" title="Sign out" className="grid h-10 w-10 place-items-center rounded-full border border-petal bg-white hover:border-krust hover:text-krust"><LogOut size={15} /></button>
      </div>
    </header>

    <div className="mx-auto grid max-w-[1600px] gap-4 p-3 sm:p-5 lg:grid-cols-[1fr_440px] lg:items-start">
      {/* Products */}
      <section className="min-w-0">
        <div className="flex gap-2">
          <label className="flex h-12 flex-1 items-center gap-3 rounded-full border-2 border-petal bg-white px-4 focus-within:border-krust"><Search size={18} className="text-cocoa" /><input ref={searchRef} autoFocus value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && shown[0]) { e.preventDefault(); add(shown[0], shown[0].variants[0].id); setQuery(""); } }} placeholder="Search products · Enter adds the top match" className="min-w-0 flex-1 bg-transparent text-sm outline-none" />{query && <button onClick={() => setQuery("")} aria-label="Clear search" className="text-cocoa hover:text-krust"><X size={16} /></button>}</label>
          <button onClick={() => setCustomOpen(true)} title="Custom item (F2)" className="flex h-12 shrink-0 items-center gap-1.5 rounded-full border-2 border-dashed border-krust bg-white px-4 text-sm font-extrabold text-krust transition hover:bg-blush"><PackagePlus size={17} /><span className="hidden sm:inline">Custom item</span></button>
        </div>
        <div className="no-scrollbar mt-3 flex gap-2 overflow-x-auto pb-1">{["All", ...categories].map((c) => <button key={c} onClick={() => setCategory(c)} className={`shrink-0 rounded-full border px-3.5 py-1.5 text-xs font-bold transition ${category === c ? "border-krust bg-krust text-white" : "border-petal bg-white text-cocoa hover:border-krust hover:text-krust"}`}>{c}</button>)}</div>
        <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">
          {shown.map((p) => {
            const inBill = p.variants.reduce((n, v) => n + qtyIn(`${p.id}:${v.id}`), 0);
            const photo = galleryOf(p)[0];
            return <div key={p.id} className={`relative flex flex-col overflow-hidden rounded-2xl border-2 bg-white transition ${inBill ? "border-krust" : "border-petal"}`}>
              {inBill > 0 && <span className="absolute right-2 top-2 z-10 grid h-7 min-w-7 place-items-center rounded-full bg-krust px-1.5 text-xs font-extrabold text-white shadow-lg ring-2 ring-white">{inBill}</span>}
              {/* Tapping the photo adds the first size, like tapping the product on a till. */}
              <button type="button" onClick={() => add(p, p.variants[0]?.id ?? "")} aria-label={`Add ${p.name}`} className="relative block aspect-[16/10] w-full overflow-hidden bg-peach">
                <TilePhoto src={photo} name={p.name} crop={p.crop} />
              </button>
              <div className="flex flex-1 flex-col p-3 pt-2.5">
                <p className="line-clamp-2 text-sm font-extrabold leading-tight">{p.name}</p>
                <p className="mt-0.5 truncate text-[10px] font-semibold uppercase tracking-wider text-cocoa">{p.category}</p>
                <div className="mt-auto flex flex-wrap gap-1.5 pt-2.5">{p.variants.map((v) => <button key={v.id} onClick={() => add(p, v.id)} className="rounded-lg bg-blush px-2 py-1.5 text-left text-[11px] font-bold text-krust-deep transition hover:bg-krust hover:text-white active:scale-95">{v.name && <span className="block leading-tight">{v.name}</span>}<span className="block text-xs">{formatInr(v.price)}</span></button>)}</div>
              </div>
            </div>;
          })}
        </div>
        {!shown.length && <div className="mt-6 rounded-3xl border border-dashed border-petal py-14 text-center text-sm text-cocoa">No products match.{query && <> <button onClick={() => setCustomOpen(true)} className="font-bold text-krust underline">Add &ldquo;{query}&rdquo; as a custom item</button></>}</div>}
      </section>

      {/* Bill */}
      <aside ref={billRef} className="rounded-3xl border-2 border-krust bg-white lg:sticky lg:top-20 lg:flex lg:max-h-[calc(100vh-6rem)] lg:flex-col">
        <div className="flex items-center justify-between border-b border-petal px-4 py-3">
          <p className="font-display text-xl">Current bill {t.items > 0 && <span className="ml-1 align-middle text-xs font-bold text-cocoa">· {t.items} item{t.items === 1 ? "" : "s"}</span>}</p>
          {lines.length > 0 && <div className="flex gap-3 text-xs font-bold"><button onClick={hold} className="text-cocoa hover:text-krust">Hold</button><button onClick={() => window.confirm("Clear this bill?") && reset()} className="text-cocoa hover:text-krust">Clear</button></div>}
        </div>
        <div className="min-h-0 flex-1 lg:overflow-y-auto">
        <div className="px-4 py-1">
          {lines.map((l) => <div key={l.key} className="flex items-center gap-2 border-b border-petal/60 py-2.5 last:border-0">
            <div className="min-w-0 flex-1"><p className="truncate text-sm font-bold">{l.name}{l.custom && <span className="badge ml-1.5 bg-butter !px-1.5 !py-0.5 align-middle text-[9px] text-cocoa">Custom</span>}</p><p className="text-[11px] text-cocoa">{l.variantName ? `${l.variantName} · ` : ""}{formatInr(l.unitPrice)}{l.custom ? ` · GST ${l.gstRate}%` : ""}</p></div>
            <div className="flex h-9 items-center rounded-full border border-petal bg-cream"><button onClick={() => setQty(l.key, l.quantity - 1)} aria-label={`One less ${l.name}`} className="grid h-full w-8 place-items-center"><Minus size={13} /></button><input value={l.quantity} onChange={(e) => setQty(l.key, Number(e.target.value.replace(/\D/g, "")) || 0)} onFocus={(e) => e.target.select()} inputMode="numeric" aria-label={`Quantity of ${l.name}`} className="w-8 bg-transparent text-center text-xs font-extrabold outline-none" /><button onClick={() => setQty(l.key, l.quantity + 1)} aria-label={`One more ${l.name}`} className="grid h-full w-8 place-items-center"><Plus size={13} /></button></div>
            <span className="w-16 text-right text-sm font-bold">{formatInr(l.unitPrice * l.quantity)}</span>
            <button onClick={() => setQty(l.key, 0)} aria-label={`Remove ${l.name}`} className="grid h-8 w-8 place-items-center rounded-full text-cocoa hover:bg-blush hover:text-krust"><Trash2 size={14} /></button>
          </div>)}
          {!lines.length && <div className="py-8 text-center text-sm text-cocoa"><ReceiptText className="mx-auto mb-2 text-petal" size={30} />Tap a product to add it.<br /><span className="text-[11px]">Not in the list? Use <b>Custom item</b> (F2).</span></div>}
        </div>

        <div className="space-y-3 border-t border-petal px-4 py-3">
          {/* Customer (optional) */}
          {customerOpen || customerName || customerPhone ? <div className="grid grid-cols-2 gap-2">
            <label className="relative"><UserRound size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-cocoa" /><input value={customerName} onChange={(e) => setCustomerName(e.target.value)} maxLength={60} placeholder="Customer name" className="input h-10 pl-8 text-xs" /></label>
            <input value={customerPhone} onChange={(e) => setCustomerPhone(e.target.value.replace(/[^\d+ ]/g, ""))} maxLength={15} inputMode="tel" placeholder="Phone" className="input h-10 text-xs" />
          </div> : <button onClick={() => setCustomerOpen(true)} className="flex items-center gap-1.5 text-xs font-bold text-cocoa hover:text-krust"><UserRound size={14} /> Add customer name / phone (optional)</button>}

          {/* Discount */}
          <div className="rounded-2xl border border-petal p-3">
            <div className="flex items-center justify-between"><span className="flex items-center gap-1.5 text-xs font-extrabold"><Percent size={14} className="text-krust" /> Discount</span>
              <div className="flex rounded-full bg-cream p-0.5 text-xs font-extrabold">{(["percent", "amount"] as const).map((d) => <button key={d} onClick={() => setDiscountType(d)} aria-pressed={discountType === d} className={`rounded-full px-3 py-1 ${discountType === d ? "bg-white text-krust shadow" : "text-cocoa"}`}>{d === "percent" ? "%" : "₹"}</button>)}</div></div>
            <div className="mt-2 flex items-center gap-2">
              {discountType === "percent" && <div className="flex gap-1">{QUICK_PERCENT.map((n) => <button key={n} onClick={() => setDiscountValue(discountValue === String(n) ? "" : String(n))} className={`h-9 rounded-lg px-2 text-xs font-bold transition ${discountValue === String(n) ? "bg-krust text-white" : "bg-cream text-cocoa hover:bg-blush"}`}>{n}%</button>)}</div>}
              <input value={discountValue} onChange={(e) => setDiscountValue(e.target.value.replace(/[^\d.]/g, ""))} inputMode="decimal" placeholder={discountType === "percent" ? "Other %" : "₹ off"} aria-label="Discount value" className="input h-9 min-w-0 flex-1 text-right text-sm" />
            </div>
            {t.discount > 0 && <p className="mt-1.5 text-right text-[11px] font-bold text-[#2f7a4a]">Customer saves {formatInr(t.discount)}{discountType === "percent" ? ` (${Math.min(100, discountNumber)}%)` : ""}</p>}
          </div>

          {/* Payment */}
          <div className="grid grid-cols-3 gap-2">{PAYMENTS.map(([m, label, Icon]) => <button key={m} onClick={() => setPayment(m)} aria-pressed={payment === m} className={`flex h-11 items-center justify-center gap-1.5 rounded-xl border-2 text-xs font-extrabold transition ${payment === m ? "border-krust bg-krust text-white" : "border-petal bg-white text-ink hover:border-krust"}`}><Icon size={15} /> {label}</button>)}</div>
          {payment === "CASH" && t.payable > 0 && <div className="rounded-2xl bg-cream p-3">
            <div className="flex items-center gap-2"><span className="text-xs font-bold text-cocoa">Cash received</span><input value={cashReceived} onChange={(e) => setCashReceived(e.target.value.replace(/[^\d.]/g, ""))} inputMode="decimal" placeholder="₹" aria-label="Cash received" className="input h-9 min-w-0 flex-1 text-right text-sm" /></div>
            <div className="mt-2 flex flex-wrap gap-1.5">{cashChips.map((n) => <button key={n} onClick={() => setCashReceived(String(n))} className="h-8 rounded-lg bg-white px-2.5 text-xs font-bold text-cocoa ring-1 ring-petal hover:text-krust hover:ring-krust">{n === t.payable ? "Exact" : formatInr(n)}</button>)}</div>
            {cash > 0 && <p className={`mt-2 flex justify-between text-sm font-extrabold ${cashShort ? "text-krust" : "text-[#2f7a4a]"}`}><span>{cashShort ? "Short by" : "Change to return"}</span><span>{formatInr(Math.abs(cash - t.payable))}</span></p>}
          </div>}

        </div>
        </div>

        {/* Totals and the main action stay in view while the bill scrolls. */}
        <div className="space-y-2 border-t-2 border-petal bg-white px-4 py-3 lg:rounded-b-3xl">
          <div className="space-y-1 rounded-2xl bg-cream p-3 text-xs">
            <div className="flex justify-between"><span className="text-cocoa">Subtotal</span><span className="font-bold">{formatInr(t.subtotal)}</span></div>
            {t.discount > 0 && <div className="flex justify-between text-krust"><span>Discount</span><span className="font-bold">-₹{t.discount.toLocaleString("en-IN")}</span></div>}
            <div className="flex justify-between"><span className="text-cocoa">GST included</span><span>₹{t.gst.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span></div>
            {t.roundOff !== 0 && <div className="flex justify-between"><span className="text-cocoa">Round off</span><span>{t.roundOff > 0 ? "+" : ""}{t.roundOff.toFixed(2)}</span></div>}
            <div className="flex items-end justify-between border-t border-petal pt-1.5"><span className="font-bold">Total</span><span className="font-display text-3xl">{formatInr(t.payable)}</span></div>
          </div>
          <button onClick={() => void save()} disabled={!lines.length || saving || cashShort} title="Save & print (F9)" className="flex h-14 w-full items-center justify-center gap-2 rounded-2xl bg-krust text-base font-extrabold text-white shadow-lg transition hover:bg-krust-deep disabled:cursor-not-allowed disabled:opacity-50"><Printer size={18} /> {saving ? "Saving…" : `Save & print · ${formatInr(t.payable)}`}</button>
          <p className="hidden text-center text-[10px] text-cocoa lg:block"><kbd className="rounded bg-cream px-1">/</kbd> search · <kbd className="rounded bg-cream px-1">Enter</kbd> add top match · <kbd className="rounded bg-cream px-1">F2</kbd> custom item · <kbd className="rounded bg-cream px-1">F9</kbd> save &amp; print</p>
          {lastBill && <div className="flex items-center justify-between rounded-xl bg-mint px-3 py-2 text-xs font-bold text-[#2f7a4a]"><span>Last bill {lastBill.id} · {formatInr(lastBill.payable)}{lastBill.change ? ` · change ${formatInr(lastBill.change)}` : ""}</span><button onClick={() => void print(lastBill)} className="flex items-center gap-1 underline"><Printer size={12} /> Print again</button></div>}
        </div>
      </aside>
    </div>

    {/* Phones and tablets: total and a jump to the bill */}
    {lines.length > 0 && <button onClick={() => billRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })} className="fixed inset-x-3 bottom-3 z-30 flex h-14 items-center justify-between rounded-2xl bg-ink px-5 text-white shadow-2xl lg:hidden"><span className="text-sm font-bold">{t.items} item{t.items === 1 ? "" : "s"}</span><span className="text-lg font-extrabold">{formatInr(t.payable)} · View bill</span></button>}

    {customOpen && <CustomItemDialog gstRates={gstRates} initialName={shown.length ? "" : query} onClose={() => setCustomOpen(false)} onAdd={(c, quantity) => { setLines((list) => [...list, { key: newId("custom-"), productId: "custom", variantId: "", name: c.name, variantName: "", unitPrice: c.price, gstRate: c.gstRate, quantity, custom: c }]); setCustomOpen(false); setQuery(""); toast.success(`${c.name} added`); searchRef.current?.focus(); }} />}

    {heldOpen && <Drawer title="Held bills" onClose={() => setHeldOpen(false)}>
      {held.map((h) => { const ht = totals(h.lines, h.discountValue ? h.discountType : "none", Number(h.discountValue) || 0); return <div key={h.id} className="flex items-center gap-3 rounded-2xl border border-petal bg-white px-4 py-3">
        <div className="min-w-0 flex-1"><p className="text-sm font-extrabold">{h.customerName || "Walk-in customer"} <span className="text-xs font-semibold text-cocoa">· {new Date(h.at).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}</span></p><p className="truncate text-[11px] text-cocoa">{ht.items} item{ht.items === 1 ? "" : "s"} · {h.lines.map((l) => l.name).join(", ")}</p></div>
        <p className="font-display text-lg">{formatInr(ht.payable)}</p>
        <button onClick={() => resume(h)} className="h-9 rounded-lg bg-krust px-3 text-xs font-bold text-white">Resume</button>
        <button onClick={() => window.confirm("Delete this held bill?") && dropHeld(h.id)} aria-label="Delete held bill" className="grid h-9 w-9 place-items-center rounded-lg border border-petal text-cocoa hover:text-krust"><Trash2 size={14} /></button>
      </div>; })}
      {!held.length && <p className="rounded-2xl border border-dashed border-petal py-10 text-center text-sm text-cocoa">No bills on hold. Use <b>Hold</b> on a bill to serve another customer first.</p>}
      <p className="text-[11px] text-cocoa">Held bills are kept on this computer only, until they are resumed or deleted.</p>
    </Drawer>}

    {historyOpen && <Drawer title={`${shop.name} · bills`} onClose={() => setHistoryOpen(false)}><StoreBillsPanel compact shopId={shop.id} /></Drawer>}
  </main>;
}

/**
 * Prints a receipt the way the dev admin set up the printer. When direct printing can't reach the
 * printer it says so (with Print in browser as a manual choice) instead of opening the PDF page.
 */
function useReceiptPrinter() {
  const config = useAppStore((s) => s.config);
  return useCallback(async (bill: StoreBill, test = false) => {
    const opts = { paperWidth: config.printer?.paperWidth, connection: config.printer?.connection, test, shop: shopOfBill(bill, config) };
    try {
      const via = await printReceipt(bill, config.branding, config.settings, opts);
      if (test) toast.success(via === "rawbt" ? "Test receipt sent to RawBT" : via === "usb" ? "Test receipt sent to the printer" : "Test receipt opened in the print window");
      return via;
    } catch (e) {
      if (e instanceof PrinterNotConnectedError) toast.error("Printer not connected", { description: "Tap Connect printer at the top, then Print again.", duration: 8000, action: { label: "Print in browser", onClick: () => void printInBrowser(bill, config.branding, config.settings, opts) } });
      else toast.error((e as Error).message);
      return null;
    }
  }, [config]);
}

/** Header chip: connect the USB receipt printer (Android tablet / Chrome), see its status, test it. */
function PrinterChip({ shop }: { shop: BillShop }) {
  const { config } = useAppStore();
  const usb = useUsbPrinter();
  const print = useReceiptPrinter();
  const test = () => void print(testBill(shop), true);
  const connection = config.printer?.connection ?? "usb";
  if (connection === "rawbt") return <button onClick={test} title="Bluetooth printing through the RawBT app · tap for a test receipt" className="flex h-10 items-center gap-1.5 rounded-full border border-[#2f7a4a]/30 bg-mint px-3 text-xs font-bold text-[#2f7a4a]"><Bluetooth size={15} /><span className="hidden sm:inline">Bluetooth · Test print</span></button>;
  if (connection === "browser" || !usb.supported) return <button onClick={test} title="Test print" className="hidden h-10 items-center gap-1.5 rounded-full border border-petal bg-white px-3 text-xs font-bold hover:border-krust hover:text-krust sm:flex"><Printer size={15} /><span className="hidden xl:inline">Test print</span></button>;
  if (usb.status === "ready") return <div className="flex h-10 items-center gap-1 rounded-full border border-[#2f7a4a]/30 bg-mint pl-3 pr-1 text-xs font-bold text-[#2f7a4a]">
    <span className="h-2 w-2 rounded-full bg-[#2f7a4a]" /><span className="hidden max-w-36 truncate md:inline" title={usb.name}>{usb.name}</span>
    <button onClick={test} title="Test print" className="grid h-8 w-8 place-items-center rounded-full hover:bg-white"><Printer size={14} /></button>
    <button onClick={() => window.confirm("Disconnect this printer? You can connect it again any time.") && void disconnectUsbPrinter()} title="Disconnect printer" className="grid h-8 w-8 place-items-center rounded-full hover:bg-white"><X size={14} /></button>
  </div>;
  return <button onClick={() => void connectUsbPrinter().then(() => toast.success("Printer connected. Receipts will print directly."), (e: Error) => !/No device selected/i.test(e.message) && toast.error(e.message))} title={usb.error || "Connect the USB receipt printer"} className={`flex h-10 items-center gap-1.5 rounded-full border px-3 text-xs font-bold ${usb.status === "error" ? "border-krust bg-blush text-krust-deep" : "border-krust text-krust hover:bg-blush"}`}>
    <Printer size={15} /><span className="hidden sm:inline">{usb.status === "connecting" ? "Connecting…" : usb.status === "error" ? "Printer problem · reconnect" : "Connect printer"}</span>
  </button>;
}

/** Product photo for a tile; falls back to the first letter when there is no photo or it fails to load. */
function TilePhoto({ src, name, crop }: { src?: string; name: string; crop?: string }) {
  const [failed, setFailed] = useState(false);
  if (!src || failed) return <span className="grid h-full w-full place-items-center font-display text-3xl text-krust/60">{name.slice(0, 1)}</span>;
  return <img src={src} alt="" loading="lazy" decoding="async" onError={() => setFailed(true)} className="h-full w-full object-cover transition duration-300 hover:scale-105" style={{ objectPosition: crop || "50% 50%" }} />;
}

/** Side panel used for held bills and today's bills. */
function Drawer({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  useEffect(() => { const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose(); addEventListener("keydown", esc); return () => removeEventListener("keydown", esc); }, [onClose]);
  return <div className="fixed inset-0 z-50 flex justify-end bg-ink/40 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label={title}><button onClick={onClose} className="absolute inset-0 cursor-default" aria-label="Close" />
    <div className="relative h-full w-full max-w-xl space-y-3 overflow-y-auto bg-cream p-4 shadow-2xl sm:p-6"><div className="mb-2 flex items-center justify-between"><h2 className="text-2xl">{title}</h2><button onClick={onClose} aria-label="Close" className="grid h-10 w-10 place-items-center rounded-full border border-petal bg-white"><X size={16} /></button></div>{children}</div>
  </div>;
}

/** Last-minute item that is not in the catalogue (new or seasonal product): name, price, quantity and GST. */
function CustomItemDialog({ gstRates, initialName, onAdd, onClose }: { gstRates: number[]; initialName: string; onAdd: (c: { name: string; price: number; gstRate: number }, quantity: number) => void; onClose: () => void }) {
  const [name, setName] = useState(initialName);
  const [price, setPrice] = useState("");
  const [qty, setQty] = useState("1");
  const [gst, setGst] = useState(gstRates.includes(5) ? 5 : gstRates[0] ?? 0);
  useEffect(() => { const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose(); addEventListener("keydown", esc); return () => removeEventListener("keydown", esc); }, [onClose]);
  const p = Number(price), q = Math.floor(Number(qty));
  const valid = name.trim().length >= 2 && p > 0 && p <= 100000 && q >= 1 && q <= 999;
  return <div className="fixed inset-0 z-[60] grid place-items-center bg-ink/50 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label="Add custom item">
    <button onClick={onClose} className="absolute inset-0 cursor-default" aria-label="Close" />
    <form onSubmit={(e) => { e.preventDefault(); if (valid) onAdd({ name: name.trim(), price: Math.round(p * 100) / 100, gstRate: gst }, q); }} className="relative w-full max-w-md rounded-3xl border-2 border-krust bg-white p-6 shadow-2xl">
      <div className="flex items-start justify-between"><div><p className="font-display text-2xl">Custom item</p><p className="mt-0.5 text-xs text-cocoa">For a new or seasonal product that isn&apos;t in the list yet. It is added to this bill only.</p></div><button type="button" onClick={onClose} aria-label="Close" className="grid h-9 w-9 shrink-0 place-items-center rounded-full border border-petal"><X size={15} /></button></div>
      <label className="mt-5 block"><span className="label">Item name</span><input autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder="e.g. Christmas Plum Cake (500g)" className="input" /></label>
      <div className="mt-3 grid grid-cols-2 gap-3">
        <label><span className="label">Price (₹, incl. GST)</span><input value={price} onChange={(e) => setPrice(e.target.value.replace(/[^\d.]/g, ""))} inputMode="decimal" placeholder="0" className="input text-right" /></label>
        <label><span className="label">Quantity</span><input value={qty} onChange={(e) => setQty(e.target.value.replace(/\D/g, ""))} onFocus={(e) => e.target.select()} inputMode="numeric" className="input text-right" /></label>
      </div>
      <div className="mt-3"><span className="label">GST</span><div className="flex gap-2">{gstRates.map((r) => <button key={r} type="button" onClick={() => setGst(r)} aria-pressed={gst === r} className={`h-10 flex-1 rounded-xl border-2 text-xs font-extrabold ${gst === r ? "border-krust bg-krust text-white" : "border-petal bg-white"}`}>{r}%</button>)}</div></div>
      <button disabled={!valid} className="action mt-5 h-12 w-full justify-center text-sm disabled:opacity-50"><Plus size={16} /> Add {q > 1 ? `${q} × ` : ""}to bill{valid ? ` · ${formatInr(p * q)}` : ""}</button>
    </form>
  </div>;
}

/** List of store bills with totals, reprint and (for dev/super admins) cancel. Used at the counter and in admin. */
export function StoreBillsPanel({ compact = false, shopId }: { compact?: boolean; shopId?: string }) {
  const { config, me } = useAppStore();
  const print = useReceiptPrinter();
  const today = istToday();
  const presets: Array<[string, string, string]> = [["Today", today, today], ["Yesterday", shiftDay(today, -1), shiftDay(today, -1)], ["Last 7 days", shiftDay(today, -6), today], ["This month", `${today.slice(0, 8)}01`, today]];
  const [[from, to], setRange] = useState<[string, string]>([today, today]);
  const shopList = config.shops?.length ? config.shops : [];
  const [shopFilter, setShopFilter] = useState(shopId ?? "");
  const [bills, setBills] = useState<StoreBill[] | null>(null);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [viewing, setViewing] = useState<StoreBill | null>(null);
  const canVoid = me?.role === "DEV_ADMIN" || me?.role === "SUPER_ADMIN";
  const [reloadKey, setReloadKey] = useState(0);
  const load = () => setReloadKey((k) => k + 1);
  useEffect(() => {
    let alive = true;
    fetch(`/api/bills?from=${from}&to=${to}${shopFilter ? `&shop=${encodeURIComponent(shopFilter)}` : ""}`, { cache: "no-store", credentials: "same-origin" })
      .then(async (r) => { const body = await r.json(); if (!r.ok) throw new Error(body.error ?? "Could not load bills"); if (alive) { setBills(body.bills); setError(""); } })
      .catch((e: Error) => alive && setError(e.message));
    return () => { alive = false; };
  }, [from, to, reloadKey, shopFilter]);
  async function cancel(b: StoreBill) {
    const reason = window.prompt(`Cancel bill ${b.id} (${formatInr(b.payable)})? Type a reason:`);
    if (reason === null) return;
    const r = await fetch(`/api/bills/${b.id}`, { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "void", reason }) });
    const body = await r.json();
    if (!r.ok) { toast.error(body.error ?? "Could not cancel the bill"); return; }
    toast.success(`Bill ${b.id} cancelled`);
    void load();
  }
  const list = (bills ?? []).filter((b) => !query || `${b.id} ${b.customerName ?? ""} ${b.customerPhone ?? ""}`.toLowerCase().includes(query.toLowerCase()));
  const paid = (bills ?? []).filter((b) => b.status === "PAID");
  const sum = (m?: BillPayment) => paid.filter((b) => !m || b.paymentMethod === m).reduce((n, b) => n + b.payable, 0);
  return <div className="space-y-4">
    {!shopId && shopList.length > 1 && <div className="flex flex-wrap gap-2">{[["", "All shops"], ...shopList.map((s) => [s.id, s.name])].map(([id, name]) => <button key={id} onClick={() => setShopFilter(id)} className={`rounded-full border px-3.5 py-1.5 text-[11px] font-bold transition ${shopFilter === id ? "border-ink bg-ink text-white" : "border-petal bg-white text-cocoa hover:border-ink"}`}>{name}</button>)}</div>}
    <div className="flex flex-wrap gap-2">{presets.map(([label, f, tt]) => <button key={label} onClick={() => setRange([f, tt])} className={`rounded-full border px-3.5 py-1.5 text-[11px] font-bold transition ${from === f && to === tt ? "border-krust bg-krust text-white" : "border-petal bg-white text-cocoa hover:border-krust"}`}>{label}</button>)}</div>
    {!compact && <div className="grid max-w-md grid-cols-2 gap-3"><label><span className="label">From</span><input type="date" value={from} max={to} onChange={(e) => setRange([e.target.value, to])} className="input" /></label><label><span className="label">To</span><input type="date" value={to} min={from} max={today} onChange={(e) => setRange([from, e.target.value])} className="input" /></label></div>}
    <div className={`grid gap-3 ${compact ? "grid-cols-2" : "grid-cols-2 lg:grid-cols-5"}`}>
      {([["Bills", String(paid.length)], ["Sales", formatInr(sum())], ["Cash", formatInr(sum("CASH"))], ["UPI", formatInr(sum("UPI"))], ["Card", formatInr(sum("CARD"))]] as const).map(([label, value]) => <div key={label} className="rounded-2xl border border-petal bg-white p-3"><p className="text-[10px] font-bold uppercase tracking-wider text-cocoa">{label}</p><p className="mt-1 font-display text-xl">{value}</p></div>)}
    </div>
    <label className="flex h-10 items-center gap-2 rounded-full border border-petal bg-white px-3"><Search size={14} className="text-cocoa" /><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find bill number, customer or phone" className="min-w-0 flex-1 bg-transparent text-xs outline-none" /></label>
    {error && <p className="rounded-xl bg-blush p-3 text-xs font-bold text-krust-deep">{error}</p>}
    {!bills && !error && <div className="grid h-24 place-items-center"><div className="h-8 w-8 animate-spin rounded-full border-4 border-petal border-t-krust" /></div>}
    <div className="space-y-2">{list.map((b) => <div key={b.id} className={`flex flex-wrap items-center gap-x-3 gap-y-1 rounded-2xl border bg-white px-4 py-3 ${b.status === "VOID" ? "border-dashed border-petal opacity-60" : "border-petal"}`}>
      <div className="min-w-0 flex-1"><p className="text-sm font-extrabold">{b.id} {!shopId && shopList.length > 1 && <span className="badge ml-1 bg-cream text-cocoa">{shopOfBill(b, config).name}</span>} {b.status === "VOID" && <span className="badge ml-1 bg-[#eee] text-[#666]">Cancelled</span>}</p><p className="truncate text-[11px] text-cocoa">{new Date(b.createdAt).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" })} · {b.items} item{b.items === 1 ? "" : "s"} · {b.paymentMethod} · {b.cashier}{b.customerName ? ` · ${b.customerName}` : ""}{b.voidReason ? ` · ${b.voidReason}` : ""}</p></div>
      <p className="font-display text-lg">{formatInr(b.payable)}</p>
      <button onClick={() => setViewing(b)} className="flex h-8 items-center gap-1 rounded-lg border border-petal bg-white px-2.5 text-[11px] font-bold hover:border-krust hover:text-krust"><Eye size={12} /> View</button>
      <button onClick={() => void print(b)} className="flex h-8 items-center gap-1 rounded-lg bg-ink px-2.5 text-[11px] font-bold text-white"><Printer size={12} /> Print</button>
      {canVoid && b.status === "PAID" && <button onClick={() => void cancel(b)} className="h-8 rounded-lg border border-petal px-2.5 text-[11px] font-bold text-krust hover:border-krust">Cancel</button>}
    </div>)}</div>
    {viewing && <div className="fixed inset-0 z-[60] grid place-items-center bg-ink/50 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label={`Bill ${viewing.id}`}>
      <button onClick={() => setViewing(null)} className="absolute inset-0 cursor-default" aria-label="Close" />
      <div className="relative flex max-h-[92vh] w-full max-w-[380px] flex-col overflow-hidden rounded-3xl bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-petal px-4 py-3"><p className="font-display text-xl">Bill {viewing.id}</p><button onClick={() => setViewing(null)} aria-label="Close" className="grid h-9 w-9 place-items-center rounded-full border border-petal"><X size={15} /></button></div>
        {/* The same receipt that prints, shown at its real 80 mm width. */}
        <iframe title={`Bill ${viewing.id}`} srcDoc={receiptHtml(viewing, config.branding, config.settings, { paperWidth: config.printer?.paperWidth, shop: shopOfBill(viewing, config) })} className="h-[60vh] w-full flex-1 border-0 bg-white" style={{ minHeight: 360 }} />
        <div className="flex gap-2 border-t border-petal p-3"><button onClick={() => void print(viewing)} className="action flex-1 justify-center"><Printer size={14} /> Print</button>{canVoid && viewing.status === "PAID" && <button onClick={() => { const b = viewing; setViewing(null); void cancel(b); }} className="h-11 rounded-xl border border-petal px-4 text-xs font-bold text-krust hover:border-krust">Cancel bill</button>}</div>
      </div>
    </div>}
    {bills && !list.length && <p className="rounded-2xl border border-dashed border-petal py-10 text-center text-sm text-cocoa">No store bills in this period.</p>}
  </div>;
}
