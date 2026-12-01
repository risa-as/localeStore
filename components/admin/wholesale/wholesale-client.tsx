"use client";

import { useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { AlertTriangle, ChevronDown, Loader2, Plus, Receipt, Tags, Trash2, Wallet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { AppSelect } from "@/components/ui/app-select";
import { useToast } from "@/hooks/use-toast";
import { formatCurrency } from "@/lib/utils";
import { iraqGovernorates } from "@/lib/constants";
import { round2, wholesaleTotals } from "@/lib/wholesale";
import {
  addWholesalePayment, createWholesaleOrder, deleteWholesaleOrder, deleteWholesalePayment,
  getTraderLastPrices, getWholesaleOrders, setProductWholesalePrice,
  type WholesaleProductOption, type WholesaleRow,
} from "@/lib/actions/wholesale.actions";

type Sales = { rows: WholesaleRow[]; totals: { sales: number; goodsCost: number; deliveryCost: number; profit: number; paid: number; remaining: number; count: number } };
type Line = { productId: string; qty: string; unitPrice: string };

const num = (v: string) => {
  const n = Number(String(v).replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace(",", "."));
  return Number.isFinite(n) ? n : 0;
};
const fmtDate = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { timeZone: "Asia/Baghdad" });

export default function WholesaleClient({ products, initialSales }: { products: WholesaleProductOption[]; initialSales: Sales }) {
  const [tab, setTab] = useState<"new" | "sales" | "prices">("new");
  const [sales, setSales] = useState(initialSales);
  const router = useRouter();
  const reload = async () => {
    const r = await getWholesaleOrders();
    if (r.ok) setSales(r.data);
    router.refresh();
  };
  const tabs = [
    { key: "new" as const, label: "بيع جديد", icon: Plus },
    { key: "sales" as const, label: `المبيعات والذمم${sales.totals.remaining > 0 ? " •" : ""}`, icon: Receipt },
    { key: "prices" as const, label: "أسعار الجملة", icon: Tags },
  ];
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap gap-1 rounded-lg bg-muted/60 p-1 w-fit">
        {tabs.map((t) => (
          <button key={t.key} type="button" onClick={() => setTab(t.key)} aria-pressed={tab === t.key}
            className={`h-9 px-3 rounded-md text-sm font-medium inline-flex items-center gap-1.5 transition-all ${tab === t.key ? "bg-background shadow-sm ring-1 ring-border" : "text-muted-foreground hover:text-foreground"}`}>
            <t.icon className="size-4" /> {t.label}
          </button>
        ))}
      </div>
      {tab === "new" && <NewSale products={products} onSaved={async () => { await reload(); setTab("sales"); }} />}
      {tab === "sales" && <SalesList sales={sales} onChanged={reload} />}
      {tab === "prices" && <PriceList products={products} onChanged={() => router.refresh()} />}
    </div>
  );
}

/* ───────────────────────── بيع جديد ───────────────────────── */

function NewSale({ products, onSaved }: { products: WholesaleProductOption[]; onSaved: () => Promise<void> }) {
  const { toast } = useToast();
  const tGov = useTranslations("Governorates");
  const [traderName, setTraderName] = useState("");
  const [traderPhone, setTraderPhone] = useState("");
  const [governorate, setGovernorate] = useState("Baghdad");
  const [address, setAddress] = useState("");
  const [note, setNote] = useState("");
  const [lines, setLines] = useState<Line[]>([]);
  const [discount, setDiscount] = useState("0");
  const [deliveryCost, setDeliveryCost] = useState("0");
  const [paidMode, setPaidMode] = useState<"full" | "partial" | "deferred">("full");
  const [paidPartial, setPaidPartial] = useState("0");
  const [lastPrices, setLastPrices] = useState<Record<string, number>>({});
  const [pending, start] = useTransition();
  const requestId = useRef<string | null>(null);
  const byId = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);

  const defaultPrice = (p: WholesaleProductOption) => lastPrices[p.id] ?? p.wholesalePrice ?? p.retailPrice;
  const parsed = lines.map((l) => ({ productId: l.productId, qty: Math.max(0, Math.floor(num(l.qty))), unitPrice: round2(num(l.unitPrice)) }));
  const { itemsTotal, discount: disc, total } = wholesaleTotals(parsed, num(discount));
  const estCost = round2(parsed.reduce((s, l) => s + (byId.get(l.productId)?.nextCost ?? 0) * l.qty, 0));
  const delivery = round2(num(deliveryCost));
  const estProfit = round2(total - estCost - delivery);
  const paidNow = paidMode === "full" ? total : paidMode === "deferred" ? 0 : Math.min(round2(num(paidPartial)), total);

  const loadTrader = async () => {
    if (traderPhone.trim().length < 10) return;
    const r = await getTraderLastPrices(traderPhone.trim());
    if (!r.ok) return;
    setLastPrices(r.data.prices);
    if (!traderName.trim() && r.data.traderName) setTraderName(r.data.traderName);
  };

  const addLine = (productId: string) => {
    const p = byId.get(productId);
    if (!p || lines.some((l) => l.productId === productId)) return;
    setLines((ls) => [...ls, { productId, qty: "1", unitPrice: String(defaultPrice(p)) }]);
  };
  const edit = (i: number, patch: Partial<Line>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));

  const problems: string[] = [];
  if (traderName.trim().length < 2) problems.push("اسم التاجر");
  // التحقق الدقيق في الخادم (يحوّل الأرقام العربية و+964) — هنا فقط أنه مكتوب.
  if (traderPhone.replace(/\D/g, "").length < 10 && traderPhone.replace(/[^٠-٩]/g, "").length < 10) problems.push("رقم هاتف التاجر");
  if (!parsed.length) problems.push("منتج واحد على الأقل");
  if (parsed.some((l) => l.qty < 1)) problems.push("كمية كل منتج");

  const submit = () =>
    start(async () => {
      requestId.current ||= crypto.randomUUID();
      const r = await createWholesaleOrder({
        requestId: requestId.current, traderName, traderPhone: traderPhone.trim(), governorate, address, note,
        items: parsed, discount: disc, deliveryCost: delivery, paidNow,
      });
      if (!r.ok) {
        toast({ variant: "destructive", description: r.message });
        return;
      }
      requestId.current = null;
      toast({ description: r.data.replay ? "هذا البيع محفوظ مسبقاً" : "سُجّل بيع الجملة وخُصم من المخزون" });
      setLines([]); setDiscount("0"); setDeliveryCost("0"); setPaidMode("full"); setPaidPartial("0"); setNote(""); setAddress("");
      await onSaved();
    });

  return (
    <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_22rem]">
      <div className="space-y-4">
        <Card title="التاجر">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="رقم الهاتف">
              <Input dir="ltr" inputMode="tel" value={traderPhone} onChange={(e) => setTraderPhone(e.target.value)} onBlur={loadTrader} placeholder="07xxxxxxxxx" />
            </Field>
            <Field label="اسم التاجر / المحل">
              <Input value={traderName} onChange={(e) => setTraderName(e.target.value)} />
            </Field>
            <Field label="المحافظة">
              <AppSelect value={governorate} onValueChange={setGovernorate}
                options={iraqGovernorates.map((g) => ({ value: g, label: tGov(g), keywords: [g] }))} />
            </Field>
            <Field label="العنوان (اختياري)">
              <Input value={address} onChange={(e) => setAddress(e.target.value)} placeholder="تسليم مباشر للتاجر" />
            </Field>
          </div>
          {Object.keys(lastPrices).length > 0 && (
            <p className="text-xs text-emerald-700 dark:text-emerald-400">تاجر سابق — تُقترح آخر أسعار باعها له.</p>
          )}
        </Card>

        <Card title="المنتجات">
          <AppSelect value="" onValueChange={addLine} placeholder="أضف منتجاً…" searchable searchPlaceholder="ابحث باسم المنتج"
            options={products.filter((p) => !lines.some((l) => l.productId === p.id)).map((p) => ({ value: p.id, label: p.name }))} />
          {lines.length === 0 ? (
            <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">لم تُضف منتجات بعد.</p>
          ) : (
            <div className="divide-y rounded-lg border">
              {lines.map((l, i) => {
                const p = byId.get(l.productId)!;
                const q = parsed[i];
                const below = q.unitPrice < p.nextCost;
                const short = q.qty > p.available;
                return (
                  <div key={l.productId} className="space-y-2 p-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-medium">{p.name}</p>
                        <p className="text-xs text-muted-foreground">
                          المفرد {formatCurrency(p.retailPrice)}
                          {p.wholesalePrice != null && <> · الجملة {formatCurrency(p.wholesalePrice)}</>}
                          {" "}· كلفة الدفعة الحالية {formatCurrency(p.nextCost)} · المتوفر {p.available}
                        </p>
                      </div>
                      <Button type="button" variant="ghost" size="icon" className="size-8 text-red-600" onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))} aria-label={`إزالة ${p.name}`}>
                        <Trash2 className="size-4" />
                      </Button>
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      <Field label="الكمية"><Input inputMode="numeric" value={l.qty} onChange={(e) => edit(i, { qty: e.target.value })} /></Field>
                      <Field label="سعر القطعة (بالألف)"><Input inputMode="decimal" value={l.unitPrice} onChange={(e) => edit(i, { unitPrice: e.target.value })} /></Field>
                      <Field label="المبلغ"><div className="flex h-10 items-center rounded-md bg-muted/50 px-3 text-sm font-semibold tabular-nums">{formatCurrency(round2(q.unitPrice * q.qty))}</div></Field>
                    </div>
                    {(below || short) && (
                      <div className="space-y-1 text-xs">
                        {below && <p className="flex items-center gap-1 text-red-600"><AlertTriangle className="size-3.5" /> السعر أقل من كلفة الدفعة الحالية ({formatCurrency(p.nextCost)}) — ستبيع بخسارة.</p>}
                        {short && <p className="flex items-center gap-1 text-amber-700"><AlertTriangle className="size-3.5" /> الكمية أكبر من المتوفر ({p.available}) — الزائد يُحسب بكلفة المنتج العامة؛ أضف دفعة إن وصلت بضاعة.</p>}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </Card>

        <Card title="ملاحظة (اختياري)">
          <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="مثال: تسليم يوم الخميس" />
        </Card>
      </div>

      {/* الملخص والدفع */}
      <div className="space-y-4 xl:sticky xl:top-20 xl:self-start">
        <Card title="الحساب">
          <Row label="مجموع الأصناف" value={formatCurrency(itemsTotal)} />
          <div className="grid grid-cols-2 gap-2">
            <Field label="خصم (بالألف)"><Input inputMode="decimal" value={discount} onChange={(e) => setDiscount(e.target.value)} /></Field>
            <Field label="كلفة توصيلك (بالألف)"><Input inputMode="decimal" value={deliveryCost} onChange={(e) => setDeliveryCost(e.target.value)} /></Field>
          </div>
          <div className="border-t pt-2">
            <Row label="الإجمالي على التاجر" value={formatCurrency(total)} strong />
          </div>
          <Row label="كلفة البضاعة (تقديرية)" value={formatCurrency(estCost)} muted />
          <Row label="الربح المتوقع" value={formatCurrency(estProfit)} color={estProfit >= 0 ? "text-emerald-700 dark:text-emerald-400" : "text-red-600"} />
          <p className="text-[11px] text-muted-foreground">الكلفة الفعلية تُسجَّل عند الحفظ من الدفعات (الأقدم أولاً).</p>
        </Card>
        <Card title="الدفع">
          <div className="flex gap-1 rounded-lg bg-muted/60 p-1">
            {([["full", "نقداً كاملاً"], ["partial", "جزء الآن"], ["deferred", "آجل"]] as const).map(([k, label]) => (
              <button key={k} type="button" onClick={() => setPaidMode(k)} aria-pressed={paidMode === k}
                className={`h-8 flex-1 rounded-md text-xs font-medium ${paidMode === k ? "bg-background shadow-sm ring-1 ring-border" : "text-muted-foreground"}`}>{label}</button>
            ))}
          </div>
          {paidMode === "partial" && (
            <Field label="المدفوع الآن (بالألف)"><Input inputMode="decimal" value={paidPartial} onChange={(e) => setPaidPartial(e.target.value)} /></Field>
          )}
          <Row label="المدفوع" value={formatCurrency(paidNow)} />
          <Row label="المتبقي على التاجر" value={formatCurrency(round2(total - paidNow))} color={total - paidNow > 0 ? "text-red-600" : undefined} />
        </Card>
        <Button type="button" className="w-full h-11" disabled={pending || problems.length > 0} onClick={submit}>
          {pending ? <Loader2 className="size-4 animate-spin" /> : <Receipt className="size-4" />} تسجيل البيع
        </Button>
        {problems.length > 0 && <p className="text-xs text-muted-foreground">أكمل: {problems.join("، ")}</p>}
      </div>
    </div>
  );
}

/* ───────────────────────── المبيعات والذمم ───────────────────────── */

function SalesList({ sales, onChanged }: { sales: Sales; onChanged: () => Promise<void> }) {
  const [open, setOpen] = useState<string | null>(null);
  const [onlyDebt, setOnlyDebt] = useState(false);
  const t = sales.totals;
  const debtors = useMemo(() => {
    const m = new Map<string, { name: string; phone: string; remaining: number; count: number }>();
    for (const r of sales.rows) if (r.remaining > 0) {
      const d = m.get(r.traderPhone) ?? { name: r.traderName, phone: r.traderPhone, remaining: 0, count: 0 };
      d.remaining = round2(d.remaining + r.remaining); d.count++;
      m.set(r.traderPhone, d);
    }
    return [...m.values()].sort((a, b) => b.remaining - a.remaining);
  }, [sales.rows]);
  const rows = onlyDebt ? sales.rows.filter((r) => r.remaining > 0) : sales.rows;

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <Stat label="المبيعات" value={formatCurrency(t.sales)} sub={`${t.count} بيع`} />
        <Stat label="كلفة البضاعة" value={formatCurrency(t.goodsCost)} />
        <Stat label="الربح" value={formatCurrency(t.profit)} tone={t.profit >= 0 ? "ok" : "bad"} sub={t.sales > 0 ? `هامش ${((t.profit / t.sales) * 100).toFixed(1)}%` : undefined} />
        <Stat label="المحصّل" value={formatCurrency(t.paid)} />
        <Stat label="ذمم على التجار" value={formatCurrency(t.remaining)} tone={t.remaining > 0 ? "bad" : undefined} />
      </div>

      {debtors.length > 0 && (
        <Card title="التجار المدينون">
          <div className="divide-y rounded-lg border">
            {debtors.map((d) => (
              <div key={d.phone} className="flex items-center justify-between gap-2 px-3 py-2 text-sm">
                <span className="min-w-0"><b>{d.name}</b> <span dir="ltr" className="text-xs text-muted-foreground">{d.phone}</span> <span className="text-xs text-muted-foreground">· {d.count} بيع</span></span>
                <span className="font-semibold tabular-nums text-red-600">{formatCurrency(d.remaining)}</span>
              </div>
            ))}
          </div>
        </Card>
      )}

      <div className="flex items-center justify-between gap-2">
        <h3 className="font-semibold">كل المبيعات</h3>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={onlyDebt} onChange={(e) => setOnlyDebt(e.target.checked)} /> غير المسدّدة فقط
        </label>
      </div>
      {rows.length === 0 ? (
        <p className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">لا توجد مبيعات جملة.</p>
      ) : (
        <div className="divide-y rounded-xl border bg-card">
          {rows.map((r) => (
            <SaleRow key={r.orderId} row={r} open={open === r.orderId} onToggle={() => setOpen(open === r.orderId ? null : r.orderId)} onChanged={onChanged} />
          ))}
        </div>
      )}
    </div>
  );
}

function SaleRow({ row: r, open, onToggle, onChanged }: { row: WholesaleRow; open: boolean; onToggle: () => void; onChanged: () => Promise<void> }) {
  const { toast } = useToast();
  const [amount, setAmount] = useState(String(r.remaining));
  const [pending, start] = useTransition();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const badge = r.status === "paid"
    ? { text: "مدفوع", cls: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400" }
    : r.status === "partial"
      ? { text: `متبقي ${formatCurrency(r.remaining)}`, cls: "bg-amber-500/10 text-amber-700 dark:text-amber-400" }
      : { text: `آجل ${formatCurrency(r.remaining)}`, cls: "bg-red-500/10 text-red-700 dark:text-red-400" };
  const run = (f: () => Promise<{ ok: boolean; message?: string }>, done: string) =>
    start(async () => {
      const res = await f();
      if (!res.ok) {
        toast({ variant: "destructive", description: res.message });
        return;
      }
      toast({ description: done });
      await onChanged();
    });

  return (
    <div>
      <button type="button" onClick={onToggle} className="flex w-full flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 text-start hover:bg-muted/40">
        <ChevronDown className={`size-4 shrink-0 transition-transform ${open ? "" : "-rotate-90"}`} />
        <span className="w-20 shrink-0 text-xs text-muted-foreground tabular-nums" dir="ltr">{fmtDate(r.createdAt)}</span>
        <span className="min-w-0 flex-1 truncate font-medium">{r.traderName}</span>
        <span className="text-xs text-muted-foreground truncate max-w-[14rem]">{r.items.map((i) => `${i.name} ×${i.qty}`).join("، ")}</span>
        <span className="font-semibold tabular-nums">{formatCurrency(r.total)}</span>
        <span className={`text-xs tabular-nums ${r.profit >= 0 ? "text-emerald-700 dark:text-emerald-400" : "text-red-600"}`}>ربح {formatCurrency(r.profit)}</span>
        <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${badge.cls}`}>{badge.text}</span>
      </button>
      {open && (
        <div className="grid gap-4 border-t bg-muted/20 p-4 lg:grid-cols-2">
          <div className="space-y-2 text-sm">
            <p className="text-xs text-muted-foreground"><span dir="ltr">{r.traderPhone}</span>{r.note ? ` · ${r.note}` : ""}</p>
            <div className="divide-y rounded-lg border bg-background">
              {r.items.map((i) => (
                <div key={i.name} className="flex justify-between px-3 py-1.5">
                  <span>{i.name} × {i.qty}</span>
                  <span className="tabular-nums">{formatCurrency(i.unitPrice)} للقطعة</span>
                </div>
              ))}
            </div>
            <Row label="الخصم" value={formatCurrency(r.discount)} muted />
            <Row label="الإجمالي" value={formatCurrency(r.total)} strong />
            <Row label="كلفة البضاعة الفعلية" value={formatCurrency(r.goodsCost)} muted />
            <Row label="كلفة توصيلك" value={formatCurrency(r.deliveryCost)} muted />
            <Row label={`الربح (${r.margin}%)`} value={formatCurrency(r.profit)} color={r.profit >= 0 ? "text-emerald-700 dark:text-emerald-400" : "text-red-600"} />
          </div>
          <div className="space-y-3 text-sm">
            <p className="flex items-center gap-1.5 font-medium"><Wallet className="size-4" /> الدفعات</p>
            {r.payments.length === 0 ? <p className="text-xs text-muted-foreground">لا دفعات بعد.</p> : (
              <div className="divide-y rounded-lg border bg-background">
                {r.payments.map((p) => (
                  <div key={p.id} className="flex items-center justify-between gap-2 px-3 py-1.5">
                    <span className="text-xs text-muted-foreground" dir="ltr">{fmtDate(p.paidAt)}</span>
                    <span className="flex-1 text-xs text-muted-foreground">{p.note}</span>
                    <span className="tabular-nums font-medium">{formatCurrency(p.amount)}</span>
                    <button type="button" className="text-red-600" aria-label="حذف الدفعة" disabled={pending}
                      onClick={() => window.confirm("حذف هذه الدفعة؟") && run(() => deleteWholesalePayment(p.id), "حُذفت الدفعة")}>
                      <Trash2 className="size-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
            <Row label="المدفوع" value={formatCurrency(r.paid)} />
            <Row label="المتبقي" value={formatCurrency(r.remaining)} color={r.remaining > 0 ? "text-red-600" : undefined} />
            {r.remaining > 0 && (
              <div className="flex gap-2">
                <Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} className="h-9" aria-label="مبلغ الدفعة بالألف" />
                <Button type="button" size="sm" className="h-9" disabled={pending}
                  onClick={() => run(() => addWholesalePayment({ orderId: r.orderId, amount: round2(num(amount)) }), "سُجّلت الدفعة")}>
                  {pending ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />} تسجيل دفعة
                </Button>
              </div>
            )}
          </div>
          <div className="lg:col-span-2 border-t pt-3">
            {confirmDelete ? (
              <div className="flex flex-col gap-3 rounded-lg border border-red-200 bg-red-50 p-3 sm:flex-row sm:items-center dark:border-red-900/60 dark:bg-red-950/30">
                <AlertTriangle className="size-5 shrink-0 text-red-600" />
                <div className="flex-1 text-sm">
                  <p className="font-medium text-red-700 dark:text-red-400">حذف بيع «{r.traderName}» نهائياً؟</p>
                  <p className="text-xs text-red-700/80 dark:text-red-400/80">
                    تعود {r.items.reduce((s, i) => s + i.qty, 0)} قطعة للمخزون وتُحذف {r.payments.length} دفعة. لا يمكن التراجع.
                  </p>
                </div>
                <div className="flex gap-2">
                  <Button type="button" size="sm" variant="outline" className="h-9" disabled={pending} onClick={() => setConfirmDelete(false)}>
                    إلغاء
                  </Button>
                  <Button type="button" size="sm" variant="destructive" className="h-9" disabled={pending}
                    onClick={() => run(() => deleteWholesaleOrder(r.orderId), "حُذف البيع وأُعيدت القطع للمخزون")}>
                    {pending ? <Loader2 className="size-4 animate-spin" /> : <Trash2 className="size-4" />} نعم، احذف البيع
                  </Button>
                </div>
              </div>
            ) : (
              <div className="flex items-center justify-between gap-3">
                <p className="text-xs text-muted-foreground">سُجّل هذا البيع خطأً؟ احذفه لتعود القطع للمخزون.</p>
                <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => setConfirmDelete(true)}
                  className="h-8 border-red-200 text-red-600 hover:bg-red-50 hover:text-red-700 dark:border-red-900/60 dark:hover:bg-red-950/40">
                  <Trash2 className="size-3.5" /> حذف البيع
                </Button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/* ───────────────────────── أسعار الجملة ───────────────────────── */

function PriceList({ products, onChanged }: { products: WholesaleProductOption[]; onChanged: () => void }) {
  const { toast } = useToast();
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(products.map((p) => [p.id, p.wholesalePrice != null ? String(p.wholesalePrice) : ""])));
  const [saving, setSaving] = useState<string | null>(null);
  const save = async (p: WholesaleProductOption) => {
    setSaving(p.id);
    const raw = values[p.id]?.trim() ?? "";
    const r = await setProductWholesalePrice(p.id, raw === "" ? null : round2(num(raw)));
    setSaving(null);
    if (!r.ok) return toast({ variant: "destructive", description: r.message });
    toast({ description: `حُفظ سعر جملة «${p.name}»` });
    onChanged();
  };
  return (
    <Card title="سعر الجملة الافتراضي لكل منتج">
      <p className="text-xs text-muted-foreground">يُقترح تلقائياً في البيع الجديد (إلا لتاجر سابق فيُقترح آخر سعر باعه له)، ويمكن تغييره في كل بيع. اتركه فارغاً لاقتراح سعر المفرد.</p>
      <div className="divide-y rounded-lg border">
        {products.map((p) => {
          const v = num(values[p.id] ?? "");
          const margin = v > 0 ? round2(((v - p.nextCost) / v) * 100) : null;
          return (
            <div key={p.id} className="flex flex-wrap items-center gap-3 px-3 py-2 text-sm">
              <span className="min-w-0 flex-1 font-medium">{p.name}</span>
              <span className="text-xs text-muted-foreground">المفرد {formatCurrency(p.retailPrice)} · الكلفة {formatCurrency(p.nextCost)}</span>
              {margin != null && <span className={`text-xs ${margin < 0 ? "text-red-600" : "text-emerald-700 dark:text-emerald-400"}`}>هامش {margin}%</span>}
              <Input inputMode="decimal" className="h-9 w-28" placeholder="بالألف" value={values[p.id] ?? ""}
                onChange={(e) => setValues((s) => ({ ...s, [p.id]: e.target.value }))} aria-label={`سعر جملة ${p.name}`} />
              <Button type="button" size="sm" variant="outline" className="h-9" disabled={saving === p.id} onClick={() => save(p)}>
                {saving === p.id ? <Loader2 className="size-4 animate-spin" /> : "حفظ"}
              </Button>
            </div>
          );
        })}
      </div>
    </Card>
  );
}

/* ───────────────────────── أدوات ───────────────────────── */

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3 rounded-xl border bg-card p-4">
      <h3 className="text-sm font-semibold">{title}</h3>
      {children}
    </section>
  );
}
function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1">
      <label className="text-xs text-muted-foreground">{label}</label>
      {children}
    </div>
  );
}
function Row({ label, value, strong, muted, color }: { label: string; value: string; strong?: boolean; muted?: boolean; color?: string }) {
  return (
    <div className={`flex items-center justify-between text-sm ${muted ? "text-muted-foreground" : ""}`}>
      <span>{label}</span>
      <span className={`tabular-nums ${strong ? "text-base font-bold" : "font-medium"} ${color ?? ""}`}>{value}</span>
    </div>
  );
}
function Stat({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: "ok" | "bad" }) {
  return (
    <div className="rounded-xl border bg-card p-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={`mt-1 text-lg font-bold tabular-nums ${tone === "ok" ? "text-emerald-700 dark:text-emerald-400" : tone === "bad" ? "text-red-600" : ""}`}>{value}</p>
      {sub && <p className="text-[11px] text-muted-foreground">{sub}</p>}
    </div>
  );
}
