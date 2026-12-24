"use client";

import { useEffect, useMemo, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { ArrowUpDown, ChevronDown, ExternalLink, Megaphone, PackagePlus, X, type LucideIcon } from "lucide-react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { getOrderCampaignLinks, getProductProfitOrders, type OrderCampaignLinks } from "@/lib/actions/profit-detail.actions";
import {
  addonCostOf,
  addonProfitOf,
  addonProfits,
  campaignProfits,
  campaignVerdict,
  linkedCampaigns,
  orderProfit,
  profitTotals,
  type CampaignProfit,
  type ProfitOrder,
  type ProfitStatus,
  type Verdict,
} from "@/lib/orders/profit-breakdown";
import { formatCurrency } from "@/lib/utils";

export type ProductCampaign = { campaignId: string; campaignName: string; amount: number; days: number };

/** ألوان حالات الطلبات الفعلية — نفس ترتيب ولغة بطاقات الأداء في صفحة التسويق. */
const ORDER_STATES: { key: ProfitStatus; label: string; color: string }[] = [
  { key: "home", label: "الرئيسية", color: "oklch(0.68 0.14 230)" },
  { key: "pending", label: "معلق", color: "oklch(0.75 0.15 75)" },
  { key: "completed", label: "مكتمل", color: "var(--pa-green)" },
  { key: "returned", label: "راجع", color: "var(--pa-danger)" },
  { key: "returnReceived", label: "استلام مرتجع", color: "oklch(0.6 0.17 300)" },
];
const VERDICTS: Record<Verdict, { label: string; className: string; title: string }> = {
  win: { label: "رابحة", className: "pa-pd-v--win", title: "الربح يغطي الصرف ويزيد" },
  even: { label: "متعادلة", className: "pa-pd-v--even", title: "الربح يساوي الصرف تقريباً (±10%)" },
  open: { label: "لم تتضح بعد", className: "pa-pd-v--open", title: "خاسرة الآن، لكن طلباتها غير المكتملة تكفي لتغطية الصرف" },
  loss: { label: "خاسرة", className: "pa-pd-v--loss", title: "حتى لو اكتملت كل طلباتها لن تغطي الصرف" },
};

/** مبلغ بالدينار بلا كسور — الكسور تأتي من تحويل الدولار ولا تفيد القارئ. */
const money = (v: number, plus = false) => {
  const text = formatCurrency(Math.round(v * 1000) / 1000);
  // علامة اتجاه: كي تبقى الإشارة قبل الرقم في النص العربي.
  return v < 0 || plus ? `\u200e${plus && v >= 0 ? "+" : ""}${text}` : text;
};
const tone = (v: number) => (v >= 0 ? "var(--pa-green-value)" : "var(--pa-danger)");
const dayFmt = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Baghdad", day: "2-digit", month: "2-digit" });
const dayTime = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Baghdad", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

// أوقات الحملات من Meta بطيئة — تُحفظ لكل (منتج + فترة + عدد طلبات).
const linksCache = new Map<string, OrderCampaignLinks>();

/** لوحة تفاصيل المنتج عند فتح صفّه: من أين جاء الربح، الحملات، الإضافات، والطلبات. */
export default function ProductDetail({ productId, since, until, product, adCost, campaigns, wholesale }: {
  productId: string;
  since: string;
  until: string;
  product: { totalQty: number; returnedQty: number };
  adCost: number;
  campaigns: ProductCampaign[];
  wholesale: boolean;
}) {
  const [orders, setOrders] = useState<ProfitOrder[] | null>(null);
  const [links, setLinks] = useState<OrderCampaignLinks | null>(null);
  const [failed, setFailed] = useState(false);
  const campaignKey = campaigns.map((c) => c.campaignId).join(",");

  useEffect(() => {
    let alive = true;
    (async () => {
      const list = await getProductProfitOrders({ productId, since, until, wholesale });
      if (!alive) return;
      setOrders(list);
      if (!campaignKey) return;
      const key = `${productId}:${since}:${until}:${campaignKey}:${list.length}`;
      const campaignIds = campaignKey.split(",");
      // تعذّر Meta لا يُخفي الأرباح: تظهر الحملات بلا ربح مع تنبيه.
      const result = linksCache.get(key) ??
        (await getOrderCampaignLinks({ campaignIds, since, until, orders: list.map(({ id, t }) => ({ id, t })) })
          .catch(() => ({ links: {}, failed: campaignIds })));
      if (!result.failed.length) linksCache.set(key, result);
      if (alive) setLinks(result);
    })().catch(() => alive && setFailed(true));
    return () => { alive = false; };
  }, [productId, since, until, wholesale, campaignKey]);

  if (failed) return <div className="pa-pd"><p className="pa-pd-card pa-pd-muted">تعذّر تحميل تفاصيل الربح. أغلق الصف وافتحه من جديد.</p></div>;
  if (!orders) return <div className="pa-pd" aria-busy="true"><div className="pa-pd-card"><span className="pa-pd-skel" /></div><div className="pa-pd-card"><span className="pa-pd-skel" /></div></div>;
  return <ProfitDetailView orders={orders} links={links} product={product} adCost={adCost} campaigns={campaigns} wholesale={wholesale} />;
}

export function ProfitDetailView({ orders, links, product, adCost, campaigns, wholesale }: {
  orders: ProfitOrder[];
  links: OrderCampaignLinks | null;
  product: { totalQty: number; returnedQty: number };
  adCost: number;
  campaigns: ProductCampaign[];
  wholesale: boolean;
}) {
  const totals = useMemo(() => profitTotals(orders), [orders]);
  const addons = useMemo(() => addonProfits(orders), [orders]);
  return (
    <div className="pa-pd">
      <ProfitSource totals={totals} product={product} adCost={adCost} />
      {campaigns.length > 0 && <Campaigns orders={orders} links={links} campaigns={campaigns} adCost={adCost} />}
      {addons.length > 0 && <Addons rows={addons} totals={totals} />}
      {orders.length > 0 && <Orders orders={orders} links={links} campaigns={campaigns} wholesale={wholesale} />}
      <p className="pa-pd-note">
        كلفة التوصيل هي المحفوظة في كل طلب من إعدادات التوصيل وقت تسجيله. كلفة البضاعة حسب الدفعات (الأقدم أولاً).
        «هامش بعد الإعلان» في الجدول محسوب من كلفة البضاعة، لا من سعر البيع.
      </p>
    </div>
  );
}

// ── 1) من أين جاء الربح ─────────────────────────────────────────────────────

function ProfitSource({ totals: t, product, adCost }: {
  totals: ReturnType<typeof profitTotals>;
  product: { totalQty: number; returnedQty: number };
  adCost: number;
}) {
  const shipped = product.totalQty + product.returnedQty;
  const returnRate = shipped > 0 ? (product.returnedQty / shipped) * 100 : 0;
  const net = t.profit - adCost;
  return (
    <section className="pa-pd-card">
      <header className="pa-pd-head">
        <span>من أين جاء الربح؟</span>
        <span className="pa-pd-sub">
          {t.orders} طلب مكتمل · {product.totalQty} قطعة
          {product.returnedQty > 0 && ` · راجع ${product.returnedQty} (${returnRate.toFixed(1)}%)`}
        </span>
      </header>
      <div className="pa-pd-chain">
        <Step label="سعر الطلبات الكلي" value={t.collected} />
        <Step sign="−" label="كلفة التوصيل" value={t.delivery} />
        <Step sign="−" label="كلفة البضاعة" value={t.goodsCost} />
        {t.addonCost > 0 && <Step sign="−" label="كلفة الإضافات" value={t.addonCost} />}
        <Step sign="=" label={adCost > 0 ? "الربح قبل الإعلان" : "صافي الربح"} value={t.profit} result
          hint={t.addonProfit !== 0 ? `منها ${money(t.addonProfit)} من الإضافات` : undefined} />
        {adCost > 0 && <Step sign="−" label="الإعلان" value={adCost} />}
        {adCost > 0 && <Step sign="=" label="الصافي" value={net} result strong />}
      </div>
      {t.avgProfit != null && (
        <p className="pa-pd-avgs">
          <span>متوسط ربح الطلب قبل الإعلان: <b>{money(t.avgProfit)}</b></span>
          {adCost > 0 && <span>الصافي للطلب: <b style={{ color: tone(net) }}>{money(net / t.orders)}</b></span>}
          {t.avgWithAddons != null && <span>مع إضافات: <b>{money(t.avgWithAddons)}</b> ({t.withAddons} طلب)</span>}
          {t.avgWithAddons != null && t.avgWithoutAddons != null &&
            <span>بدون إضافات: <b>{money(t.avgWithoutAddons)}</b> ({t.orders - t.withAddons} طلب)</span>}
        </p>
      )}
    </section>
  );
}

function Step({ sign, label, value, hint, result, strong }: {
  sign?: "−" | "="; label: string; value: number; hint?: string; result?: boolean; strong?: boolean;
}) {
  return (
    <div className={`pa-pd-step${strong ? " pa-pd-step--strong" : ""}`}>
      {sign && <span className="pa-pd-step-sign" aria-hidden="true">{sign}</span>}
      <div className="pa-detail-label">{label}</div>
      <div className="pa-pd-step-val" style={{ color: result ? tone(value) : undefined }}>{money(value)}</div>
      {hint && <div className="pa-pd-hint">{hint}</div>}
    </div>
  );
}

// ── 2) ربح كل حملة ──────────────────────────────────────────────────────────

function OrderCounts({ row }: { row: CampaignProfit }) {
  if (!row.orders) return <span className="pa-pd-muted">0</span>;
  const present = ORDER_STATES.filter((st) => row.counts[st.key] > 0);
  return (
    <span className="pa-pd-orders" title={present.map((st) => `${st.label}: ${row.counts[st.key]}`).join(" · ")}>
      <b>{row.orders}</b>
      <span className="pa-pd-ostack">
        {present.map((st) => <span key={st.key} style={{ width: `${(row.counts[st.key] / row.orders) * 100}%`, background: st.color }} />)}
      </span>
    </span>
  );
}

function Campaigns({ orders, links, campaigns, adCost }: {
  orders: ProfitOrder[]; links: OrderCampaignLinks | null; campaigns: ProductCampaign[]; adCost: number;
}) {
  const data = useMemo(
    () => links && campaignProfits(orders, campaigns.map((c) => c.campaignId), links.links),
    [orders, links, campaigns],
  );
  const failed = new Set(links?.failed);
  const spend = campaigns.reduce((s, c) => s + c.amount, 0);
  const rest = adCost - spend;
  const rows = campaigns
    .map((c) => {
      const row = failed.has(c.campaignId) ? undefined : data?.campaigns.get(c.campaignId);
      return { ...c, row, net: row ? row.profit - c.amount : null };
    })
    .sort((a, b) => (b.net ?? -Infinity) - (a.net ?? -Infinity) || b.amount - a.amount);
  const shared = data ? [...data.campaigns.values()].some((r) => r.shared > 0) : false;
  const present = ORDER_STATES.filter((st) => orders.some((o) => o.status === st.key));
  const loading = !links;
  const cell = (v: number | undefined, color?: string) =>
    loading ? <span className="pa-pd-skel" /> : v === undefined ? <span className="pa-pd-muted">—</span> : <span style={{ color }}>{money(v)}</span>;

  return (
    <section className="pa-pd-card">
      <header className="pa-pd-head">
        <span>ربح كل حملة <span className="pa-pd-count">{campaigns.length}</span></span>
        <span className="pa-pd-sub">الصافي = ربح طلباتها المكتملة − صرفها</span>
      </header>
      <div className="pa-pd-scroll">
        <table className="pa-pd-table">
          <thead>
            <tr>
              <th>الحملة</th><th>الطلبات</th><th>المكتملة</th><th>ربح المنتج</th><th>ربح الإضافات</th><th>الصرف</th>
              <th>كلفة الطلب</th><th>الصافي</th><th>متوقع</th><th>النتيجة</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((c) => {
              const verdict = c.row && c.net != null ? VERDICTS[campaignVerdict(c.net, c.amount, c.row.expected)] : null;
              return (
                <tr key={c.campaignId}>
                  <td className="pa-pd-tname">
                    <span title={c.campaignName}>{c.campaignName}</span>
                    <small>{c.days} يوم{c.row && c.row.shared > 0 ? ` · ${c.row.shared} طلب مشترك` : ""}</small>
                  </td>
                  <td>{loading ? <span className="pa-pd-skel" /> : c.row ? <OrderCounts row={c.row} /> : <span className="pa-pd-muted">—</span>}</td>
                  <td>{loading ? <span className="pa-pd-skel" /> : c.row?.counts.completed ?? "—"}</td>
                  <td>{cell(c.row?.productProfit)}</td>
                  <td>{cell(c.row?.addonProfit)}</td>
                  <td>{money(c.amount)}</td>
                  <td>{cell(c.row && c.row.weight > 0 ? c.amount / c.row.weight : undefined)}</td>
                  <td className="pa-pd-strong">{cell(c.net ?? undefined, c.net != null ? tone(c.net) : undefined)}</td>
                  <td>{c.row && c.row.openOrders > 0
                    ? <span title={`لو اكتملت ${c.row.openOrders} طلبات لم تكتمل بعد`}>{money(c.row.expected, true)}<small>{c.row.openOrders} طلب</small></span>
                    : cell(undefined)}</td>
                  <td>{verdict ? <span className={`pa-pd-v ${verdict.className}`} title={verdict.title}>{verdict.label}</span> : cell(undefined)}</td>
                </tr>
              );
            })}
            {data && (data.outside.orders > 0) && (
              <tr className="pa-pd-toutside">
                <td className="pa-pd-tname"><span title="وصلت في ساعات لم تكن فيها أي حملة لهذا المنتج تصرف، أو «إضافات فقط»">خارج الحملات</span></td>
                <td><OrderCounts row={data.outside} /></td>
                <td>{data.outside.counts.completed}</td>
                <td>{money(data.outside.productProfit)}</td>
                <td>{money(data.outside.addonProfit)}</td>
                <td>—</td><td>—</td>
                <td className="pa-pd-strong" style={{ color: tone(data.outside.profit) }}>{money(data.outside.profit)}</td>
                <td>{data.outside.openOrders > 0 ? <span>{money(data.outside.expected, true)}<small>{data.outside.openOrders} طلب</small></span> : "—"}</td>
                <td>بلا صرف</td>
              </tr>
            )}
            {rest > 0.01 && (
              <tr className="pa-pd-toutside">
                <td className="pa-pd-tname"><span title="مصاريف إعلان للمنتج غير مرتبطة بحملة معروفة">إعلان غير مرتبط بحملة</span></td>
                <td>—</td><td>—</td><td>—</td><td>—</td><td>{money(rest)}</td><td>—</td>
                <td className="pa-pd-strong" style={{ color: tone(-1) }}>{money(-rest)}</td><td>—</td><td>—</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <div className="pa-pd-camp-foot">
        <span className="pa-pd-legend" style={{ marginTop: 0 }}>
          {present.map((st) => <span key={st.key} className="pa-pd-leg"><i style={{ background: st.color }} />{st.label}</span>)}
        </span>
        <span>
          الطلب يُنسب للحملة التي كانت تعمل لحظة وصوله.
          {shared && " إن عملت حملتان معاً قُسم ربحه بينهما بالتساوي."}
          {failed.size > 0 && ` تعذّر جلب أوقات ${failed.size} حملة من Meta، فقد تظهر طلباتها خارج الحملات.`}
        </span>
      </div>
    </section>
  );
}

// ── 3) الإضافات ─────────────────────────────────────────────────────────────

function Addons({ rows, totals }: { rows: ReturnType<typeof addonProfits>; totals: ReturnType<typeof profitTotals> }) {
  return (
    <section className="pa-pd-card">
      <header className="pa-pd-head">
        <span>ربح الإضافات <span className="pa-pd-count">{money(totals.addonProfit)}</span></span>
        <span className="pa-pd-sub">
          {totals.profit > 0 && `${((totals.addonProfit / totals.profit) * 100).toFixed(0)}% من الربح قبل الإعلان · `}من الطلبات المكتملة
        </span>
      </header>
      <div className="pa-pd-scroll">
        <table className="pa-pd-table">
          <thead>
            <tr><th>الإضافة</th><th>المبيع</th><th>أخذها</th><th>الإيراد</th><th>الكلفة</th><th>الربح</th><th>ربح القطعة</th></tr>
          </thead>
          <tbody>
            {rows.flatMap((a) => [
              <tr key={a.name}>
                <td className="pa-pd-tname"><span>{a.name}</span></td>
                <td>{a.qty}</td>
                <td>{((a.orders / totals.orders) * 100).toFixed(0)}%<small>{a.orders} طلب</small></td>
                <td>{money(a.revenue)}</td>
                <td>{money(a.cost)}</td>
                <td className="pa-pd-strong" style={{ color: tone(a.profit) }}>{money(a.profit)}</td>
                <td>{money(a.profit / a.qty)}</td>
              </tr>,
              // أكثر من كلفة أو سعر: صف لكل فترة، لأن ربح القطعة تغيّر.
              ...(a.tiers.length > 1 ? a.tiers.map((x) => (
                <tr key={`${a.name}:${x.price}:${x.cost}`} className="pa-pd-tsub">
                  <td className="pa-pd-tname">
                    <span>بكلفة {money(x.cost)} وسعر {money(x.price)}</span>
                    <small><bdi dir="ltr">{dayFmt.format(x.from)} – {dayFmt.format(x.to)}</bdi></small>
                  </td>
                  <td>{x.qty}</td><td />
                  <td>{money(x.price * x.qty)}</td>
                  <td>{money(x.cost * x.qty)}</td>
                  <td style={{ color: tone(x.profit) }}>{money(x.profit)}</td>
                  <td>{money(x.price - x.cost)}</td>
                </tr>
              )) : []),
            ])}
          </tbody>
        </table>
      </div>
    </section>
  );
}

// ── 4) الطلبات ──────────────────────────────────────────────────────────────

const PAGE = 25;
type Sort = "new" | "high" | "low";
type Group = "completed" | "open" | "returned";
const GROUPS: { key: Group; label: string; has: (s: ProfitStatus) => boolean }[] = [
  { key: "completed", label: "المكتملة", has: (s) => s === "completed" },
  { key: "open", label: "لم تكتمل", has: (s) => s === "home" || s === "pending" },
  { key: "returned", label: "الراجعة", has: (s) => s === "returned" || s === "returnReceived" },
];
/** داخل الجدول بلا «د.ع» — العملة مذكورة مرة واحدة فوقه. */
const amount = (v: number) => money(v).replace(" د.ع", "");
const minus = (v: number) => (v > 0 ? amount(-v) : "—");

function Orders({ orders, links, campaigns, wholesale }: {
  orders: ProfitOrder[]; links: OrderCampaignLinks | null; campaigns: ProductCampaign[]; wholesale: boolean;
}) {
  const locale = useLocale();
  const tGov = useTranslations("Governorates");
  const [open, setOpen] = useState(false);
  const [group, setGroup] = useState<Group>("completed");
  const [campaign, setCampaign] = useState("");
  const [addon, setAddon] = useState("");
  const [sort, setSort] = useState<Sort>("new");
  const [shown, setShown] = useState(PAGE);
  const names = useMemo(() => new Map(campaigns.map((c) => [c.campaignId, c.campaignName])), [campaigns]);
  const hasAddons = orders.some((o) => o.addons.length > 0);

  // الحملة والإضافات أولاً، ليعكس عدد كل حالة التصفية المختارة.
  const rows = useMemo(() => (open ? orders.map((o) => ({ o, hits: linkedCampaigns(o, links?.links ?? {}) })) : []), [open, orders, links]);
  type Row = (typeof rows)[number];
  const inCampaign = (r: Row, v: string) => !v || (v === "outside" ? r.hits.length === 0 : r.hits.includes(v));
  const inAddon = (r: Row, v: string) => !v || (v === "with") === (r.o.addons.length > 0);
  const inGroup = (r: Row) => GROUPS.find((g) => g.key === group)!.has(r.o.status);
  const matching = rows.filter((r) => inCampaign(r, campaign) && inAddon(r, addon)).map((r) => r.o);
  const list = matching
    .filter((o) => GROUPS.find((g) => g.key === group)!.has(o.status))
    .sort((a, b) => (sort === "new" ? b.t - a.t : sort === "high" ? orderProfit(b) - orderProfit(a) : orderProfit(a) - orderProfit(b)));
  // عدد كل خيار ضمن الحالة والتصفية الأخرى — أي ما سيظهر فعلاً عند اختياره.
  const campaignCount = (v: string) => rows.filter((r) => inGroup(r) && inAddon(r, addon) && inCampaign(r, v)).length;
  const addonCount = (v: string) => rows.filter((r) => inGroup(r) && inCampaign(r, campaign) && inAddon(r, v)).length;
  const change = <T,>(set: (v: T) => void) => (v: T) => { set(v); setShown(PAGE); };
  const total = list.reduce((s, o) => s + orderProfit(o), 0);
  const losing = list.filter((o) => orderProfit(o) < 0).length;
  const returned = group === "returned";

  return (
    <section className="pa-pd-card">
      <button type="button" className="pa-pd-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span>ربح كل طلب <span className="pa-pd-count">{orders.length}</span></span>
        <ChevronDown className="h-4 w-4" style={{ transform: open ? "rotate(180deg)" : undefined }} aria-hidden="true" />
      </button>
      {open && (
        <>
          <div className="pa-pd-filters">
            <div className="pa-pd-tabs" role="group" aria-label="حالة الطلبات">
              {GROUPS.map((g) => (
                <button key={g.key} type="button" aria-pressed={group === g.key} onClick={() => change(setGroup)(g.key)}>
                  {g.label} <b>{matching.filter((o) => g.has(o.status)).length}</b>
                </button>
              ))}
            </div>
            {campaigns.length > 0 && links && (
              <Filter icon={Megaphone} label="الحملة" value={campaign} onChange={change(setCampaign)} active={campaign !== ""}
                options={[["", "الكل"], ...campaigns.map((c): [string, string] => [c.campaignId, c.campaignName]), ["outside", "خارج الحملات"]]}
                count={campaignCount} />
            )}
            {hasAddons && (
              <Filter icon={PackagePlus} label="الإضافات" value={addon} onChange={change(setAddon)} active={addon !== ""}
                options={[["", "الكل"], ["with", "مع إضافات"], ["without", "بدون إضافات"]]} count={addonCount} />
            )}
            {(campaign || addon) && (
              <button type="button" className="pa-pd-clear" onClick={() => { setCampaign(""); setAddon(""); setShown(PAGE); }}>
                <X className="h-3.5 w-3.5" aria-hidden="true" /> مسح التصفية
              </button>
            )}
            <div className="pa-pd-sort">
              <Filter icon={ArrowUpDown} label="الترتيب" value={sort} onChange={change((v: string) => setSort(v as Sort))}
                options={[["new", "الأحدث أولاً"], ["high", "الأعلى ربحاً"], ["low", "الأقل ربحاً"]]} />
            </div>
          </div>

          {returned ? (
            <p className="pa-pd-osum">الطلبات الراجعة بلا ربح ولا خسارة.</p>
          ) : list.length > 0 && (
            <p className="pa-pd-osum">
              <span>{group === "open" ? "الربح المتوقع" : "الربح"} <b style={{ color: tone(total) }}>{money(total)}</b></span>
              <span>متوسط الطلب <b>{money(total / list.length)}</b></span>
              {losing > 0 && (
                <button type="button" onClick={() => change((v: Sort) => setSort(v))("low")}>{losing} طلب خاسر</button>
              )}
              <span className="pa-pd-osum-unit">المبالغ في الجدول بالدينار</span>
            </p>
          )}

          {list.length === 0 ? <p className="pa-pd-empty">لا توجد طلبات بهذه التصفية.</p> : (
            <div className="pa-pd-scroll">
              <table className="pa-pd-table pa-pd-otable">
                <thead>
                  <tr><th>الطلب</th><th>المحتوى</th><th>سعر الطلب</th><th>التوصيل</th><th>البضاعة</th><th>الإضافات</th><th>{group === "open" ? "الربح المتوقع" : "الربح"}</th><th>الحملة</th></tr>
                </thead>
                <tbody>
                  {list.slice(0, shown).map((o) => {
                    const hits = linkedCampaigns(o, links?.links ?? {});
                    const label = hits.map((id) => names.get(id)).join(" + ");
                    const profit = orderProfit(o);
                    const extra = addonProfitOf(o);
                    return (
                      <tr key={o.id} className={!returned && profit < 0 ? "pa-pd-oloss" : undefined}>
                        <td className="pa-pd-tname">
                          {/* الجملة تُدار في صفحتها ولا تظهر في صفحة الطلبات. */}
                          <a href={wholesale ? `/${locale}/admin/wholesale` : `/${locale}/admin/orders?status=all&query=${o.id}`}
                            target="_blank" rel="noreferrer" title="فتح الطلب في صفحة الطلبات">
                            {o.customer} <ExternalLink className="h-3 w-3" aria-hidden="true" />
                          </a>
                          <small>{tGov.has(o.governorate) ? tGov(o.governorate) : o.governorate} · <bdi dir="ltr">{dayTime.format(o.t)}</bdi></small>
                        </td>
                        <td className="pa-pd-ocontent">
                          <span>{o.qty === 0 ? "إضافات فقط" : o.qty === 1 ? "قطعة واحدة" : o.qty === 2 ? "قطعتان" : `${o.qty} ${o.qty <= 10 ? "قطع" : "قطعة"}`}</span>
                          {o.addons.map((a, i) => <span key={i} className="pa-pd-chip">{a.name} ×{a.qty}</span>)}
                        </td>
                        <td data-label="سعر الطلب" className="pa-pd-oprice">{amount(o.collected)}</td>
                        <td data-label="التوصيل" className="pa-pd-ocost">{minus(o.delivery)}</td>
                        <td data-label="البضاعة" className="pa-pd-ocost">{minus(o.goodsCost)}</td>
                        <td data-label="الإضافات" className="pa-pd-ocost">{minus(addonCostOf(o))}</td>
                        <td data-label="الربح" className="pa-pd-oprofit">
                          {returned ? <span className="pa-pd-muted">بلا ربح</span> : (
                            <span>
                              <b style={{ color: tone(profit) }}>{amount(profit)}</b>
                              {extra !== 0 && <small>منها {amount(extra)} من الإضافات</small>}
                            </span>
                          )}
                        </td>
                        <td data-label="الحملة" className="pa-pd-tcamp">
                          {hits.length ? <span title={label}>{label}</span> : <span className="pa-pd-muted">{links ? "خارج الحملات" : "—"}</span>}
                          {hits.length > 1 && <small>مشترك بين {hits.length} حملات</small>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {list.length > shown && (
            <button type="button" className="pa-pd-more" onClick={() => setShown(shown + PAGE)}>عرض المزيد ({list.length - shown})</button>
          )}
        </>
      )}
    </section>
  );
}

/** Radix لا يقبل قيمة فارغة لخيار، فـ«الكل» ("") تُمرَّر إليه بهذا الاسم. */
const ALL = "all";

function Filter({ icon: Icon, label, value, onChange, options, active = false, count }: {
  icon: LucideIcon; label: string; value: string; onChange: (v: string) => void; options: [string, string][];
  active?: boolean; count?: (v: string) => number;
}) {
  return (
    <Select dir="rtl" value={value || ALL} onValueChange={(v) => onChange(v === ALL ? "" : v)}>
      <SelectTrigger aria-label={label} data-active={active} className="pa-pd-filter">
        <span className="pa-pd-filter-text">
          <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="pa-pd-filter-label">{label}</span>
          <b><SelectValue>{options.find(([v]) => v === value)?.[1]}</SelectValue></b>
        </span>
      </SelectTrigger>
      <SelectContent className="max-w-[min(22rem,calc(100vw-2rem))]">
        {options.map(([v, text]) => (
          <SelectItem key={v || ALL} value={v || ALL} className="text-[13px]">
            <span className="flex items-baseline gap-2">
              {text}
              {count && <span className="text-xs tabular-nums text-muted-foreground">{count(v)}</span>}
            </span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
