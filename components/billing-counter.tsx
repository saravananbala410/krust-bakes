"use client";

import Link from "next/link";
import { ArrowLeft, Banknote, Eye, CreditCard, FileText, LogOut, Minus, Plus, Printer, ReceiptText, Search, Smartphone, Trash2, UserRound, X } from "lucide-react";
import { type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { useAppStore } from "@/lib/app-store";
import { printBill, receiptHtml } from "@/lib/bill-print";
import { formatInr } from "@/lib/gst";
import { BILLING_ROLES, galleryOf, sellableCatalog, type BillPayment, type StoreBill } from "@/lib/store-core";
import type { Product } from "@/lib/types";

/*
 * Store billing counter (/billing): pick products from the website catalogue, set quantities,
 * discount and payment mode, then save and print an 80 mm receipt. Bills are saved on the server
 * (apart from online orders), which re-checks every price.
 */

type Line = { key: string; productId: string; variantId: string; name: string; variantName: string; unitPrice: number; gstRate: number; quantity: number };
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

export function BillingCounter() {
  const { me, loaded, refresh, logout } = useAppStore();
  useEffect(() => { void refresh(); }, [refresh]);
  if (!loaded) return <main className="grid min-h-screen place-items-center bg-cream"><div className="h-12 w-12 animate-spin rounded-full border-4 border-petal border-t-krust" /></main>;
  if (!me) return <BillingLogin />;
  if (!BILLING_ROLES.includes(me.role)) return <main className="grid min-h-screen place-items-center bg-cream p-6"><div className="max-w-sm rounded-3xl border-2 border-krust bg-white p-8 text-center"><ReceiptText className="mx-auto text-krust" /><p className="mt-3 font-display text-2xl">No billing access</p><p className="mt-2 text-sm text-cocoa">Your account ({me.name}) can&apos;t use the billing counter. Ask the dev admin for a Billing staff account.</p><button onClick={() => void logout()} className="action mx-auto mt-5">Sign out</button></div></main>;
  return <CounterScreen key={me.id} />;
}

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

function CounterScreen() {
  const { config, me, logout } = useAppStore();
  const products = useMemo(() => sellableCatalog(config).filter((p) => p.active !== false), [config]);
  const categories = useMemo(() => [...new Set(products.map((p) => p.category))], [products]);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("All");
  const [lines, setLines] = useState<Line[]>([]);
  const [discountType, setDiscountType] = useState<"amount" | "percent">("amount");
  const [discountValue, setDiscountValue] = useState("");
  const [payment, setPayment] = useState<BillPayment>("CASH");
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [saving, setSaving] = useState(false);
  const [lastBill, setLastBill] = useState<StoreBill | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const billRef = useRef<HTMLDivElement>(null);
  const discountNumber = Math.max(0, Number(discountValue) || 0);
  const t = totals(lines, discountValue ? discountType : "none", discountNumber);

  // "/" jumps to search, like most tills; Esc clears it.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement)?.closest?.("input, textarea, select");
      if (e.key === "/" && !typing) { e.preventDefault(); searchRef.current?.focus(); }
      if (e.key === "Escape" && document.activeElement === searchRef.current) setQuery("");
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);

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
  const reset = () => { setLines([]); setDiscountValue(""); setPayment("CASH"); setCustomerName(""); setCustomerPhone(""); };

  async function save() {
    if (!lines.length || saving) return;
    setSaving(true);
    try {
      const r = await fetch("/api/bills", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ lines: lines.map(({ productId, variantId, quantity }) => ({ productId, variantId, quantity })), discountType: discountValue ? discountType : "none", discountValue: discountNumber, paymentMethod: payment, customerName, customerPhone }) });
      const body = await r.json();
      if (!r.ok) throw new Error(body.error ?? "Could not save the bill");
      const bill = body.bill as StoreBill;
      setLastBill(bill);
      reset();
      toast.success(`Bill ${bill.id} saved · ${formatInr(bill.payable)}`);
      await printBill(bill, config.branding, config.settings);
      searchRef.current?.focus();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  const qtyIn = (key: string) => lines.find((l) => l.key === key)?.quantity ?? 0;
  const canAdmin = me?.role === "DEV_ADMIN" || me?.role === "SUPER_ADMIN";

  return <main className="min-h-screen bg-cream pb-24 text-ink lg:pb-0">
    <header className="sticky top-0 z-30 border-b border-petal bg-white/95 backdrop-blur">
      <div className="mx-auto flex h-16 max-w-[1600px] items-center gap-3 px-3 sm:px-5">
        <img src={config.branding.logoUrl} alt="" className="h-10 w-10 shrink-0 rounded-xl object-contain" />
        <div className="min-w-0 flex-1"><p className="truncate font-display text-lg leading-tight sm:text-xl">Billing counter</p><p className="truncate text-[11px] font-semibold text-cocoa">{config.branding.storeName}</p></div>
        <button onClick={() => setHistoryOpen(true)} className="flex h-10 items-center gap-1.5 rounded-full border border-petal bg-white px-3 text-xs font-bold hover:border-krust hover:text-krust"><FileText size={15} /><span className="hidden sm:inline">Today&apos;s bills</span></button>
        {canAdmin && <Link href="/admin" className="hidden h-10 items-center gap-1.5 rounded-full border border-petal bg-white px-3 text-xs font-bold hover:border-krust hover:text-krust sm:flex"><ArrowLeft size={14} /> Admin</Link>}
        <button onClick={() => void logout()} aria-label="Sign out" className="grid h-10 w-10 place-items-center rounded-full border border-petal bg-white hover:border-krust hover:text-krust"><LogOut size={15} /></button>
      </div>
    </header>

    <div className="mx-auto grid max-w-[1600px] gap-4 p-3 sm:p-5 lg:grid-cols-[1fr_420px] lg:items-start">
      {/* Products */}
      <section className="min-w-0">
        <label className="flex h-12 items-center gap-3 rounded-full border-2 border-petal bg-white px-4 focus-within:border-krust"><Search size={18} className="text-cocoa" /><input ref={searchRef} autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search products  ( / )" className="min-w-0 flex-1 bg-transparent text-sm outline-none" />{query && <button onClick={() => setQuery("")} aria-label="Clear search" className="text-cocoa hover:text-krust"><X size={16} /></button>}</label>
        <div className="no-scrollbar mt-3 flex gap-2 overflow-x-auto pb-1">{["All", ...categories].map((c) => <button key={c} onClick={() => setCategory(c)} className={`shrink-0 rounded-full border px-3.5 py-1.5 text-xs font-bold transition ${category === c ? "border-krust bg-krust text-white" : "border-petal bg-white text-cocoa hover:border-krust hover:text-krust"}`}>{c}</button>)}</div>
        <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-4">
          {shown.map((p) => {
            const inBill = p.variants.reduce((n, v) => n + qtyIn(`${p.id}:${v.id}`), 0);
            const photo = galleryOf(p)[0];
            return <div key={p.id} className={`relative flex flex-col overflow-hidden rounded-2xl border-2 bg-white transition ${inBill ? "border-krust" : "border-petal"}`}>
              {inBill > 0 && <span className="absolute right-2 top-2 z-10 grid h-7 min-w-7 place-items-center rounded-full bg-krust px-1.5 text-xs font-extrabold text-white shadow-lg ring-2 ring-white">{inBill}</span>}
              {/* Tapping the photo adds the first size, like tapping the product on a till. */}
              <button type="button" onClick={() => add(p, p.variants[0]?.id ?? "")} aria-label={`Add ${p.name}`} className="relative block aspect-[16/10] w-full overflow-hidden bg-peach">
                {photo ? <img src={photo} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover transition duration-300 hover:scale-105" style={{ objectPosition: p.crop || "50% 50%" }} />
                  : <span className="grid h-full w-full place-items-center font-display text-3xl text-krust/60">{p.name.slice(0, 1)}</span>}
              </button>
              <div className="flex flex-1 flex-col p-3 pt-2.5">
              <p className="line-clamp-2 text-sm font-extrabold leading-tight">{p.name}</p>
              <p className="mt-0.5 truncate text-[10px] font-semibold uppercase tracking-wider text-cocoa">{p.category}{p.eggless ? " · Eggless" : ""}</p>
              <div className="mt-auto flex flex-wrap gap-1.5 pt-2.5">{p.variants.map((v) => <button key={v.id} onClick={() => add(p, v.id)} className="rounded-lg bg-blush px-2 py-1.5 text-left text-[11px] font-bold text-krust-deep transition hover:bg-krust hover:text-white active:scale-95"><span className="block leading-tight">{v.name}</span><span className="block text-xs">{formatInr(v.price)}</span></button>)}</div>
              </div>
            </div>;
          })}
        </div>
        {!shown.length && <div className="mt-6 rounded-3xl border border-dashed border-petal py-14 text-center text-sm text-cocoa">No products match. Try another word.</div>}
      </section>

      {/* Bill */}
      <aside ref={billRef} className="rounded-3xl border-2 border-krust bg-white lg:sticky lg:top-20 lg:flex lg:max-h-[calc(100vh-6rem)] lg:flex-col">
        <div className="flex items-center justify-between border-b border-petal px-4 py-3"><p className="font-display text-xl">Current bill</p>{lines.length > 0 && <button onClick={reset} className="text-xs font-bold text-cocoa hover:text-krust">Clear</button>}</div>
        <div className="min-h-24 flex-1 overflow-y-auto px-4 py-2">
          {lines.map((l) => <div key={l.key} className="flex items-center gap-2 border-b border-petal/60 py-2.5 last:border-0">
            <div className="min-w-0 flex-1"><p className="truncate text-sm font-bold">{l.name}</p><p className="text-[11px] text-cocoa">{l.variantName} · {formatInr(l.unitPrice)}</p></div>
            <div className="flex h-9 items-center rounded-full border border-petal bg-cream"><button onClick={() => setQty(l.key, l.quantity - 1)} aria-label={`One less ${l.name}`} className="grid h-full w-8 place-items-center"><Minus size={13} /></button><input value={l.quantity} onChange={(e) => setQty(l.key, Number(e.target.value.replace(/\D/g, "")) || 0)} inputMode="numeric" aria-label={`Quantity of ${l.name}`} className="w-8 bg-transparent text-center text-xs font-extrabold outline-none" /><button onClick={() => setQty(l.key, l.quantity + 1)} aria-label={`One more ${l.name}`} className="grid h-full w-8 place-items-center"><Plus size={13} /></button></div>
            <span className="w-16 text-right text-sm font-bold">{formatInr(l.unitPrice * l.quantity)}</span>
            <button onClick={() => setQty(l.key, 0)} aria-label={`Remove ${l.name}`} className="grid h-8 w-8 place-items-center rounded-full text-cocoa hover:bg-blush hover:text-krust"><Trash2 size={14} /></button>
          </div>)}
          {!lines.length && <p className="py-8 text-center text-sm text-cocoa">Tap a product size to add it to the bill.</p>}
        </div>
        <div className="space-y-3 border-t border-petal px-4 py-3">
          <div className="grid grid-cols-2 gap-2">
            <label className="relative"><UserRound size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-cocoa" /><input value={customerName} onChange={(e) => setCustomerName(e.target.value)} maxLength={60} placeholder="Customer name" className="input h-10 pl-8 text-xs" /></label>
            <input value={customerPhone} onChange={(e) => setCustomerPhone(e.target.value.replace(/[^\d+ ]/g, ""))} maxLength={15} inputMode="tel" placeholder="Phone (optional)" className="input h-10 text-xs" />
          </div>
          <div className="flex items-center gap-2">
            <span className="text-xs font-bold text-cocoa">Discount</span>
            <div className="flex rounded-full bg-cream p-0.5 text-xs font-extrabold">{(["amount", "percent"] as const).map((d) => <button key={d} onClick={() => setDiscountType(d)} className={`rounded-full px-3 py-1 ${discountType === d ? "bg-white text-krust shadow" : "text-cocoa"}`}>{d === "amount" ? "₹" : "%"}</button>)}</div>
            <input value={discountValue} onChange={(e) => setDiscountValue(e.target.value.replace(/[^\d.]/g, ""))} inputMode="decimal" placeholder="0" className="input h-9 flex-1 text-right text-sm" />
          </div>
          <div className="grid grid-cols-3 gap-2">{PAYMENTS.map(([m, label, Icon]) => <button key={m} onClick={() => setPayment(m)} aria-pressed={payment === m} className={`flex h-11 items-center justify-center gap-1.5 rounded-xl border-2 text-xs font-extrabold transition ${payment === m ? "border-krust bg-krust text-white" : "border-petal bg-white text-ink hover:border-krust"}`}><Icon size={15} /> {label}</button>)}</div>
          <div className="space-y-1 rounded-2xl bg-cream p-3 text-xs">
            <div className="flex justify-between"><span className="text-cocoa">Subtotal ({t.items} item{t.items === 1 ? "" : "s"})</span><span className="font-bold">{formatInr(t.subtotal)}</span></div>
            {t.discount > 0 && <div className="flex justify-between text-krust"><span>Discount</span><span className="font-bold">-₹{t.discount.toLocaleString("en-IN")}</span></div>}
            <div className="flex justify-between"><span className="text-cocoa">GST included</span><span>₹{t.gst.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span></div>
            {t.roundOff !== 0 && <div className="flex justify-between"><span className="text-cocoa">Round off</span><span>{t.roundOff > 0 ? "+" : ""}{t.roundOff.toFixed(2)}</span></div>}
            <div className="flex items-end justify-between border-t border-petal pt-1.5"><span className="font-bold">Total</span><span className="font-display text-3xl">{formatInr(t.payable)}</span></div>
          </div>
          <button onClick={() => void save()} disabled={!lines.length || saving} className="flex h-14 w-full items-center justify-center gap-2 rounded-2xl bg-krust text-base font-extrabold text-white shadow-lg transition hover:bg-krust-deep disabled:cursor-not-allowed disabled:opacity-50"><Printer size={18} /> {saving ? "Saving…" : `Save & print · ${formatInr(t.payable)}`}</button>
          {lastBill && <div className="flex items-center justify-between rounded-xl bg-mint px-3 py-2 text-xs font-bold text-[#2f7a4a]"><span>Last bill {lastBill.id} · {formatInr(lastBill.payable)}</span><button onClick={() => void printBill(lastBill, config.branding, config.settings)} className="flex items-center gap-1 underline"><Printer size={12} /> Print again</button></div>}
        </div>
      </aside>
    </div>

    {/* Phones and tablets: total and a jump to the bill */}
    {lines.length > 0 && <button onClick={() => billRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })} className="fixed inset-x-3 bottom-3 z-30 flex h-14 items-center justify-between rounded-2xl bg-ink px-5 text-white shadow-2xl lg:hidden"><span className="text-sm font-bold">{t.items} item{t.items === 1 ? "" : "s"}</span><span className="text-lg font-extrabold">{formatInr(t.payable)} · View bill</span></button>}

    {historyOpen && <div className="fixed inset-0 z-50 flex justify-end bg-ink/40 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label="Today's bills"><button onClick={() => setHistoryOpen(false)} className="absolute inset-0 cursor-default" aria-label="Close" />
      <div className="relative h-full w-full max-w-xl overflow-y-auto bg-cream p-4 shadow-2xl sm:p-6"><div className="mb-4 flex items-center justify-between"><h2 className="text-2xl">Store bills</h2><button onClick={() => setHistoryOpen(false)} aria-label="Close" className="grid h-10 w-10 place-items-center rounded-full border border-petal bg-white"><X size={16} /></button></div><StoreBillsPanel compact /></div>
    </div>}
  </main>;
}

/** List of store bills with totals, reprint and (for dev/super admins) cancel. Used at the counter and in admin. */
export function StoreBillsPanel({ compact = false }: { compact?: boolean }) {
  const { config, me } = useAppStore();
  const today = istToday();
  const presets: Array<[string, string, string]> = [["Today", today, today], ["Yesterday", shiftDay(today, -1), shiftDay(today, -1)], ["Last 7 days", shiftDay(today, -6), today], ["This month", `${today.slice(0, 8)}01`, today]];
  const [[from, to], setRange] = useState<[string, string]>([today, today]);
  const [bills, setBills] = useState<StoreBill[] | null>(null);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [viewing, setViewing] = useState<StoreBill | null>(null);
  const canVoid = me?.role === "DEV_ADMIN" || me?.role === "SUPER_ADMIN";
  const [reloadKey, setReloadKey] = useState(0);
  const load = () => setReloadKey((k) => k + 1);
  useEffect(() => {
    let alive = true;
    fetch(`/api/bills?from=${from}&to=${to}`, { cache: "no-store", credentials: "same-origin" })
      .then(async (r) => { const body = await r.json(); if (!r.ok) throw new Error(body.error ?? "Could not load bills"); if (alive) { setBills(body.bills); setError(""); } })
      .catch((e: Error) => alive && setError(e.message));
    return () => { alive = false; };
  }, [from, to, reloadKey]);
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
    <div className="flex flex-wrap gap-2">{presets.map(([label, f, tt]) => <button key={label} onClick={() => setRange([f, tt])} className={`rounded-full border px-3.5 py-1.5 text-[11px] font-bold transition ${from === f && to === tt ? "border-krust bg-krust text-white" : "border-petal bg-white text-cocoa hover:border-krust"}`}>{label}</button>)}</div>
    {!compact && <div className="grid max-w-md grid-cols-2 gap-3"><label><span className="label">From</span><input type="date" value={from} max={to} onChange={(e) => setRange([e.target.value, to])} className="input" /></label><label><span className="label">To</span><input type="date" value={to} min={from} max={today} onChange={(e) => setRange([from, e.target.value])} className="input" /></label></div>}
    <div className={`grid gap-3 ${compact ? "grid-cols-2" : "grid-cols-2 lg:grid-cols-5"}`}>
      {([["Bills", String(paid.length)], ["Sales", formatInr(sum())], ["Cash", formatInr(sum("CASH"))], ["UPI", formatInr(sum("UPI"))], ["Card", formatInr(sum("CARD"))]] as const).map(([label, value]) => <div key={label} className="rounded-2xl border border-petal bg-white p-3"><p className="text-[10px] font-bold uppercase tracking-wider text-cocoa">{label}</p><p className="mt-1 font-display text-xl">{value}</p></div>)}
    </div>
    <label className="flex h-10 items-center gap-2 rounded-full border border-petal bg-white px-3"><Search size={14} className="text-cocoa" /><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find bill number, customer or phone" className="min-w-0 flex-1 bg-transparent text-xs outline-none" /></label>
    {error && <p className="rounded-xl bg-blush p-3 text-xs font-bold text-krust-deep">{error}</p>}
    {!bills && !error && <div className="grid h-24 place-items-center"><div className="h-8 w-8 animate-spin rounded-full border-4 border-petal border-t-krust" /></div>}
    <div className="space-y-2">{list.map((b) => <div key={b.id} className={`flex flex-wrap items-center gap-x-3 gap-y-1 rounded-2xl border bg-white px-4 py-3 ${b.status === "VOID" ? "border-dashed border-petal opacity-60" : "border-petal"}`}>
      <div className="min-w-0 flex-1"><p className="text-sm font-extrabold">{b.id} {b.status === "VOID" && <span className="badge ml-1 bg-[#eee] text-[#666]">Cancelled</span>}</p><p className="truncate text-[11px] text-cocoa">{new Date(b.createdAt).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" })} · {b.items} item{b.items === 1 ? "" : "s"} · {b.paymentMethod} · {b.cashier}{b.customerName ? ` · ${b.customerName}` : ""}{b.voidReason ? ` · ${b.voidReason}` : ""}</p></div>
      <p className="font-display text-lg">{formatInr(b.payable)}</p>
      <button onClick={() => setViewing(b)} className="flex h-8 items-center gap-1 rounded-lg border border-petal bg-white px-2.5 text-[11px] font-bold hover:border-krust hover:text-krust"><Eye size={12} /> View</button>
      <button onClick={() => void printBill(b, config.branding, config.settings)} className="flex h-8 items-center gap-1 rounded-lg bg-ink px-2.5 text-[11px] font-bold text-white"><Printer size={12} /> Print</button>
      {canVoid && b.status === "PAID" && <button onClick={() => void cancel(b)} className="h-8 rounded-lg border border-petal px-2.5 text-[11px] font-bold text-krust hover:border-krust">Cancel</button>}
    </div>)}</div>
    {viewing && <div className="fixed inset-0 z-[60] grid place-items-center bg-ink/50 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label={`Bill ${viewing.id}`}>
      <button onClick={() => setViewing(null)} className="absolute inset-0 cursor-default" aria-label="Close" />
      <div className="relative flex max-h-[92vh] w-full max-w-[380px] flex-col overflow-hidden rounded-3xl bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-petal px-4 py-3"><p className="font-display text-xl">Bill {viewing.id}</p><button onClick={() => setViewing(null)} aria-label="Close" className="grid h-9 w-9 place-items-center rounded-full border border-petal"><X size={15} /></button></div>
        {/* The same receipt that prints, shown at its real 80 mm width. */}
        <iframe title={`Bill ${viewing.id}`} srcDoc={receiptHtml(viewing, config.branding, config.settings)} className="h-[60vh] w-full flex-1 border-0 bg-white" style={{ minHeight: 360 }} />
        <div className="flex gap-2 border-t border-petal p-3"><button onClick={() => void printBill(viewing, config.branding, config.settings)} className="action flex-1 justify-center"><Printer size={14} /> Print</button>{canVoid && viewing.status === "PAID" && <button onClick={() => { const b = viewing; setViewing(null); void cancel(b); }} className="h-11 rounded-xl border border-petal px-4 text-xs font-bold text-krust hover:border-krust">Cancel bill</button>}</div>
      </div>
    </div>}
    {bills && !list.length && <p className="rounded-2xl border border-dashed border-petal py-10 text-center text-sm text-cocoa">No store bills in this period.</p>}
  </div>;
}
