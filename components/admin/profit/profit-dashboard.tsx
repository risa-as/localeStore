"use client";

import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Tajawal } from "next/font/google";
import { formatCurrency } from "@/lib/utils";
import ProfitExportButton from "@/components/admin/profit-export-button";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronLeft,
} from "lucide-react";
import { getCampaignRealOrders, type CampaignOrdersResult } from "@/lib/actions/insights.actions";
import type { RealOrders } from "@/lib/meta/insights";
import "./profit-dashboard.css";

const tajawal = Tajawal({
  subsets: ["arabic"],
  weight: ["400", "500", "700", "800", "900"],
  variable: "--font-tajawal",
});

// ── Types ──────────────────────────────────────────────────────────────────

export type ProductStat = {
  productId: string;
  name: string;
  totalQty: number;
  totalRevenue: number;
  totalCost: number;
  totalProfit: number;
  orderCount: number;
  returnedQty: number;
  /** «wholesale» = صف بيع الجملة للمنتج (بلا مصاريف إعلانات). */
  channel?: "retail" | "wholesale";
};

/** مفتاح صف فريد: المنتج نفسه قد يظهر مرتين (مفرد + جملة). */
const rowKey = (p: { productId: string; channel?: string }) =>
  p.channel === "wholesale" ? `${p.productId}:wholesale` : p.productId;

export type DailyPoint = {
  date: string;
  revenue: number;
  profit: number;
  orders: number;
};

export type ProfitDashboardProps = {
  productStats: ProductStat[];
  /** ملخص مبيعات الجملة في الفترة (الإيراد صافٍ بعد توصيلك، والذمم = غير المحصّل). */
  wholesaleSummary?: { orders: number; revenue: number; cost: number; profit: number; receivable: number };
  dailySeries: DailyPoint[];
  orderSummary: {
    totalOrderCount: number;
    baghdadOrderCount: number;
    othersOrderCount: number;
    totalGrossRevenue: number;
    totalActualShippingCost: number;
    baghdadActualShippingCost: number;
    othersActualShippingCost: number;
  };
  fefoActive: boolean;
  fefoFallbackQty: number;
  /** سياق التصدير — يمرر من الصفحة ليُبنى ملف Excel بقيم ما-لو الحيّة. */
  exportContext: {
    from: string;
    to: string;
    summary: {
      totalOrderCount: number;
      baghdadOrderCount: number;
      othersOrderCount: number;
      totalGrossRevenue: number;
      totalActualShippingCost: number;
      baghdadActualShippingCost: number;
      othersActualShippingCost: number;
    };
  };
  /** ما-لو مصاريف التشغيل — يُمرَّر للأعلى للتصدير يطابق الشاشة. */
  onWhatIfChange?: (next: { ads: number; opex: number }) => void;
  expenses: {
    totalAdCost: number;
    totalExpenses: number;
    adByProduct: { productId: string; name: string; amount: number }[];
    expenseByCategory: { category: string; amount: number }[];
    /** الإجمالي المستورد فعلياً من Meta (بوحدة الألف د.ع) — للشفافية. */
    importedAdTotalIQD?: number;
    /** الإدخال اليدوي الذي استبدله Meta (بوحدة الألف د.ع). */
    replacedManualTotal?: number;
    /** مُعرّفات المنتجات التي لها صفوف Meta مستوردة في الفترة — لشارة المصدر. */
    importedProductIds?: string[];
    /** إدخالات دولارية استُبعدت لغياب سعر صرف يغطّي بدايتها (بالدولار). */
    droppedNoFxTotal?: number;
    droppedNoFxCount?: number;
  };
  /** تحذير صحّة مزامنة الصرف الإعلاني (فشل/تأخّر) — null إن كانت سليمة. */
  adSyncWarning?: string | null;
  /** حملات كل منتج ضمن الفترة (بوحدة الألف د.ع) — تُعرض عند فتح صف المنتج. */
  campaignsByProduct?: Record<
    string,
    { campaignId: string; campaignName: string; amount: number; days: number }[]
  >;
  /** Same metrics for the immediately preceding period, for the delta badges. */
  comparison: {
    collected: number;
    netProfit: number;
    margin: number;
    orders: number;
  } | null;
  /** Orders whose totalPrice does not equal their own line items + shipping. */
  inconsistentOrders: {
    id: string;
    date: string;
    expected: number;
    actual: number;
    diff: number;
    items: string;
  }[];
};

const DONUT_PALETTE = [
  "oklch(0.72 0.15 155)",
  "oklch(0.66 0.13 175)",
  "oklch(0.68 0.13 200)",
  "oklch(0.70 0.13 230)",
  "oklch(0.64 0.11 260)",
  "oklch(0.66 0.10 290)",
  "oklch(0.62 0.03 250)",
];

type SortKey = "name" | "qty" | "revenue" | "profit" | "margin";
type ChartMetric = "profit" | "revenue" | "orders";

const marginOf = (p: ProductStat) =>
  p.totalRevenue > 0 ? (p.totalProfit / p.totalRevenue) * 100 : 0;

// ── Component ──────────────────────────────────────────────────────────────

export default function ProfitDashboard({
  productStats: rawProductStats,
  wholesaleSummary,
  dailySeries,
  orderSummary,
  fefoActive,
  fefoFallbackQty,
  exportContext,
  expenses,
  adSyncWarning,
  campaignsByProduct,
  comparison,
  inconsistentOrders,
  onWhatIfChange,
}: ProfitDashboardProps) {
  // Expense inputs start from the real database figures and can be overridden
  // locally for what-if analysis. Overrides are never persisted.
  const [adsExpense, setAdsExpense] = useState(expenses.totalAdCost);
  const [opexExpense, setOpexExpense] = useState(expenses.totalExpenses);
  // شفافية التكامل: المستورد من Meta والإدخال اليدوي المستبدل (اختياريان).
  const importedAdTotalIQD = expenses.importedAdTotalIQD ?? 0;
  const replacedManualTotal = expenses.replacedManualTotal ?? 0;
  // إدخالات دولارية خارج الحساب لغياب سعر الصرف — تُعرض كتحذير صريح.
  const droppedNoFxTotal = expenses.droppedNoFxTotal ?? 0;
  const droppedNoFxCount = expenses.droppedNoFxCount ?? 0;
  // إبلاغ الأب بقيم ما-لو للتصدير (مرة عند التركيب ومع كل تغيير).
  useEffect(() => {
    onWhatIfChange?.({ ads: adsExpense, opex: opexExpense });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [adsExpense, opexExpense]);
  const [searchQuery, setSearchQuery] = useState("");
  const [sortKey, setSortKey] = useState<SortKey | null>(null);
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const [chartMetric, setChartMetric] = useState<ChartMetric>("profit");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [warnOpen, setWarnOpen] = useState(false);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  // منتج صُرف عليه إعلانياً ولم يبع شيئاً في الفترة لا صف له في إحصاءات الطلبات،
  // فيختفي من الجدول رغم أنه خسارة صافية — وهو أول ما يجب أن يُرى. نُلحقه بصفوف
  // صفرية (لا تغيّر أي إجمالي) ليظهر بتكلفته الإعلانية.
  const productStats = useMemo(() => {
    const known = new Set(rawProductStats.filter((p) => p.channel !== "wholesale").map((p) => p.productId));
    const extra = (expenses.adByProduct ?? [])
      .filter((a) => a.amount > 0 && !known.has(a.productId))
      .map((a) => ({
        productId: a.productId,
        name: a.name,
        totalQty: 0,
        totalRevenue: 0,
        totalCost: 0,
        totalProfit: 0,
        orderCount: 0,
        returnedQty: 0,
        channel: "retail" as const,
      }));
    return extra.length > 0 ? [...rawProductStats, ...extra] : rawProductStats;
  }, [rawProductStats, expenses.adByProduct]);

  const totals = useMemo(
    () =>
      productStats.reduce(
        (acc, p) => ({
          qty: acc.qty + p.totalQty,
          revenue: acc.revenue + p.totalRevenue,
          cost: acc.cost + p.totalCost,
          profit: acc.profit + p.totalProfit,
          returned: acc.returned + p.returnedQty,
        }),
        { qty: 0, revenue: 0, cost: 0, profit: 0, returned: 0 },
      ),
    [productStats],
  );

  const allExpenses = adsExpense + opexExpense;
  const netProfit = totals.profit;
  const realProfit = netProfit - allExpenses;
  const margin = totals.revenue > 0 ? (netProfit / totals.revenue) * 100 : 0;
  const realMargin =
    totals.revenue > 0 ? (realProfit / totals.revenue) * 100 : 0;
  const adsActive = adsExpense > 0;

  // Per-product ad spend. Uses the real per-campaign distribution; when the
  // admin overrides the total, the real split is scaled proportionally so the
  // relative weighting between products is preserved. Falls back to revenue
  // share only when there is no campaign data to scale.
  // مُعرّفات المنتجات ذات صفوف Meta مستوردة — لشارة "Meta" على عمود الإعلان.
  const importedProductIds = useMemo(
    () => new Set(expenses.importedProductIds ?? []),
    [expenses.importedProductIds],
  );
  const adByProduct = useMemo(() => {
    const map = new Map<string, number>();
    const realTotal = expenses.totalAdCost;
    if (realTotal > 0) {
      const scale = adsExpense / realTotal;
      for (const a of expenses.adByProduct)
        map.set(a.productId, a.amount * scale);
    } else if (adsExpense > 0) {
      // توزيع احتياطي على إيراد المفرد فقط — الجملة لا تتحمل إعلانات.
      const retail = productStats.filter((p) => p.channel !== "wholesale");
      const retailRevenue = retail.reduce((s, p) => s + p.totalRevenue, 0);
      if (retailRevenue > 0)
        for (const p of retail) map.set(p.productId, adsExpense * (p.totalRevenue / retailRevenue));
    }
    return map;
  }, [expenses, adsExpense, productStats]);
  /** إعلان الصف: صفوف الجملة صفر دائماً. */
  const adOf = useCallback(
    (p: { productId: string; channel?: string }) => (p.channel === "wholesale" ? 0 : adByProduct.get(p.productId) ?? 0),
    [adByProduct],
  );

  // ── Products: search + sort ──────────────────────────────────────────────

  const ranked = useMemo(
    () =>
      [...productStats]
        .sort((a, b) => (b.totalProfit - adOf(b)) - (a.totalProfit - adOf(a)))
        .map((p, i) => ({ ...p, rank: i + 1 })),
    [productStats, adOf],
  );

  const visibleProducts = useMemo(() => {
    const q = searchQuery.trim();
    let list = q
      ? ranked.filter((p) => p.name.toLowerCase().includes(q.toLowerCase()))
      : ranked;
    if (sortKey) {
      const dir = sortDir === "asc" ? 1 : -1;
      list = [...list].sort((a, b) => {
        if (sortKey === "name") return a.name.localeCompare(b.name, "ar") * dir;
        if (sortKey === "qty") return (a.totalQty - b.totalQty) * dir;
        if (sortKey === "revenue")
          return (a.totalRevenue - b.totalRevenue) * dir;
        if (sortKey === "profit") return (a.totalProfit - b.totalProfit) * dir;
        return (marginOf(a) - marginOf(b)) * dir;
      });
    }
    return list;
  }, [ranked, searchQuery, sortKey, sortDir]);

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) setSortDir(sortDir === "asc" ? "desc" : "asc");
    else {
      setSortKey(key);
      setSortDir("asc");
    }
  };

  const sortArrow = (key: SortKey) =>
    sortKey !== key ? null : sortDir === "asc" ? (
      <ArrowUp className="inline w-3 h-3" />
    ) : (
      <ArrowDown className="inline w-3 h-3" />
    );

  const lowMarginProducts = ranked.filter(
    (p) => p.totalRevenue > 0 && marginOf(p) < 15,
  );

  // ── Cost composition bar (share of what was collected) ───────────────────

  // المبيعات كلها (أساس نسب التكاليف)، والمحصَّل فعلاً = بعد طرح ذمم الجملة غير المقبوضة.
  const collected = orderSummary.totalGrossRevenue;
  const receivable = wholesaleSummary?.receivable ?? 0;
  const deliveryCost = orderSummary.totalActualShippingCost;
  const pctOf = (n: number) => (collected > 0 ? (n / collected) * 100 : 0);
  const composition = [
    {
      label: "تكلفة البضاعة",
      pct: pctOf(totals.cost),
      color: "var(--pa-grey-blue)",
    },
    {
      label: "تكلفة التوصيل",
      pct: pctOf(deliveryCost),
      color: "var(--pa-blue)",
    },
    { label: "المصاريف", pct: pctOf(allExpenses), color: "var(--pa-danger)" },
    {
      label: "صافي الربح",
      pct: pctOf(Math.max(0, realProfit)),
      color: "var(--pa-green)",
    },
  ];

  // ── Chart geometry ───────────────────────────────────────────────────────

  const chart = useMemo(() => {
    const W = 800;
    const H = 260;
    const points = dailySeries;
    if (points.length === 0) return null;

    const isLine = chartMetric === "profit";
    // Net profit is shown cumulatively so the line reads as growth over the
    // period; revenue and orders are per-day magnitudes, so they stay as bars.
    let values: number[];
    if (isLine) {
      const cumulative: number[] = [];
      let run = 0;
      for (const p of points) {
        run += p.profit;
        cumulative.push(run);
      }
      values = cumulative;
    } else if (chartMetric === "revenue") {
      values = points.map((p) => p.revenue);
    } else {
      values = points.map((p) => p.orders);
    }

    const max = Math.max(...values, 1);
    const min = Math.min(...values, 0);
    const span = max - min || 1;
    const y = (v: number) => H - 20 - ((v - min) / span) * (H - 40);
    const x = (i: number) =>
      points.length === 1 ? W / 2 : (i / (points.length - 1)) * W;

    const coords = values.map((v, i) => ({ x: x(i), y: y(v) }));
    const linePath = coords
      .map(
        (c, i) => `${i === 0 ? "M" : "L"}${c.x.toFixed(1)},${c.y.toFixed(1)}`,
      )
      .join(" ");
    const areaPath =
      coords.length > 0 ? `${linePath} L${W},${H - 20} L0,${H - 20} Z` : "";

    const barW = Math.max(2, (W / points.length) * 0.6);
    const bars = values.map((v, i) => {
      const top = y(v);
      return {
        x: x(i) - barW / 2,
        y: top,
        w: barW,
        h: Math.max(1, H - 20 - top),
      };
    });

    // Six evenly spaced x labels (DD/MM), matching the handoff.
    const labelCount = Math.min(6, points.length);
    const labels = Array.from({ length: labelCount }, (_, i) => {
      const idx = Math.round(
        (i / Math.max(1, labelCount - 1)) * (points.length - 1),
      );
      const [, m, d] = points[idx].date.split("-");
      return `${d}/${m}`;
    });

    return {
      isLine,
      linePath,
      areaPath,
      bars,
      labels,
      coords,
      W,
      H,
      values,
      dates: points.map((p) => p.date),
      // Per-index anchor positions, so the hover indicator lines up with both
      // the line's vertices and the tops of the bars.
      xs: values.map((_, i) => x(i)),
      ys: values.map((v) => y(v)),
      count: points.length,
    };
  }, [dailySeries, chartMetric]);

  /**
   * Map a pointer position to the nearest data point. The SVG's internal
   * coordinate system stays left-to-right even inside `dir="rtl"`, and
   * getBoundingClientRect is in screen space, so this mapping holds in RTL.
   */
  const pickHoverIndex = (clientX: number, el: SVGSVGElement) => {
    if (!chart || chart.count === 0) return;
    const rect = el.getBoundingClientRect();
    if (rect.width === 0) return;
    const ratio = (clientX - rect.left) / rect.width;
    const idx = Math.round(ratio * (chart.count - 1));
    setHoverIdx(Math.max(0, Math.min(chart.count - 1, idx)));
  };

  const formatChartValue = (v: number) =>
    chartMetric === "orders" ? `${v} طلب` : formatCurrency(v);

  const chartMeta: Record<ChartMetric, { title: string; sub: string }> = {
    profit: {
      title: "تطوّر صافي الربح",
      sub: "تراكمي عبر أيام الفترة المحددة",
    },
    revenue: { title: "الإيراد اليومي", sub: "الإيراد الصافي لكل يوم" },
    orders: { title: "الطلبات اليومية", sub: "عدد الطلبات المكتملة لكل يوم" },
  };

  // ── Comparison badges vs previous period ─────────────────────────────────

  const comparisonBadges = useMemo(() => {
    if (!comparison) return [];
    const pctDelta = (now: number, before: number) =>
      before === 0 ? null : ((now - before) / Math.abs(before)) * 100;
    return [
      { label: "ما حُصِّل", delta: pctDelta(collected, comparison.collected) },
      {
        label: "صافي الربح",
        delta: pctDelta(realProfit, comparison.netProfit),
      },
      {
        label: "هامش الربح",
        delta: realMargin - comparison.margin,
        isPoints: true,
      },
      {
        label: "عدد الطلبات",
        delta: pctDelta(orderSummary.totalOrderCount, comparison.orders),
      },
    ];
  }, [comparison, collected, realProfit, realMargin, orderSummary]);

  // ── Donut ────────────────────────────────────────────────────────────────

  const donut = useMemo(() => {
    const items = ranked.slice(0, 7).map((p, i) => ({
      name: p.name,
      revenue: p.totalRevenue,
      pct: totals.revenue > 0 ? (p.totalRevenue / totals.revenue) * 100 : 0,
      color: DONUT_PALETTE[i % DONUT_PALETTE.length],
    }));
    const segments: string[] = [];
    let cursor = 0;
    for (const it of items) {
      const start = cursor;
      cursor = start + it.pct;
      segments.push(`${it.color} ${start.toFixed(2)}% ${cursor.toFixed(2)}%`);
    }
    const stops = segments.join(", ");
    return { items, gradient: stops ? `conic-gradient(${stops})` : "none" };
  }, [ranked, totals.revenue]);

  const insights = useMemo(() => {
    if (ranked.length === 0) return [];
    const top = ranked[0];
    const worst = [...ranked]
      .filter((p) => p.totalRevenue > 0)
      .sort((a, b) => marginOf(a) - marginOf(b))[0];
    const avgPerOrder =
      orderSummary.totalOrderCount > 0
        ? realProfit / orderSummary.totalOrderCount
        : 0;
    return [
      {
        label: "أعلى منتج ربحاً بعد الإعلان",
        value: top.name,
        meta: `${formatCurrency(top.totalProfit - adOf(top))} قبل المصاريف العامة`,
        color: "var(--pa-green)",
      },
      {
        label: "أقل هامش قبل الإعلان",
        value: worst?.name ?? "—",
        meta: worst ? `هامش ${marginOf(worst).toFixed(1)}%` : "—",
        color: "var(--pa-danger)",
      },
      {
        label: "متوسط الربح لكل طلب",
        value: formatCurrency(avgPerOrder),
        meta: `من أصل ${orderSummary.totalOrderCount} طلب`,
        color: "var(--pa-blue)",
      },
    ];
  }, [ranked, realProfit, adOf, orderSummary.totalOrderCount]);

  // 13 fixed columns: #, name, qty, returned, revenue, cost, profit,
  // margin, the 4 ad columns, and profit share.
  const colSpan = 13;

  return (
    <div className={`pa-root ${tajawal.className}`} dir="rtl" lang="ar">
      <div className="pa-inner">
        {/* مزامنة الصرف الإعلاني متوقفة/فاشلة — الربح المعروض أعلى من الحقيقي. */}
        {adSyncWarning && (
          <div className="pa-warn" style={{ marginBottom: 12 }}>
            <div className="pa-warn-toggle" style={{ cursor: "default" }}>
              <span className="pa-warn-icon" aria-hidden>
                <AlertTriangle className="w-3.5 h-3.5" />
              </span>
              <span className="pa-warn-title flex-1 text-right">
                {adSyncWarning}
              </span>
            </div>
          </div>
        )}

        {/* إدخالات دولارية سقطت من الحساب لغياب سعر صرف يغطّي تاريخ بدايتها —
            بلا هذا التنبيه يختفي المبلغ من التقرير بلا أثر. */}
        {droppedNoFxCount > 0 && (
          <div className="pa-warn" style={{ marginBottom: 12 }}>
            <div className="pa-warn-toggle" style={{ cursor: "default" }}>
              <span className="pa-warn-icon" aria-hidden>
                <AlertTriangle className="w-3.5 h-3.5" />
              </span>
              <span className="pa-warn-title flex-1 text-right">
                {droppedNoFxCount} إدخال إعلاني بالدولار خارج الحساب — لا سعر صرف
                يغطّي تاريخ بدايته (بقيمة {droppedNoFxTotal.toLocaleString("en-US")}$).
                أضِف سعر صرف من صفحة المصاريف ليُحتسب.
              </span>
            </div>
          </div>
        )}

        {/* ── Data integrity warning ───────────────────────────────────── */}
        {inconsistentOrders.length > 0 && (
          <div className="pa-warn">
            <button
              type="button"
              className="pa-warn-toggle"
              onClick={() => setWarnOpen((v) => !v)}
              aria-expanded={warnOpen}
            >
              <span className="pa-warn-icon" aria-hidden>
                <AlertTriangle className="w-3.5 h-3.5" />
              </span>
              <span className="pa-warn-title flex-1 text-right">
                تنبيه: {inconsistentOrders.length} طلب مبلغه لا يطابق أصنافه
              </span>
              <ChevronDown
                className={`w-4 h-4 pa-warn-chevron ${warnOpen ? "pa-warn-chevron--open" : ""}`}
                aria-hidden
              />
            </button>

            {warnOpen && (
              <>
                <div className="pa-meta mt-2 mb-3">
                  المبلغ المُحصَّل يختلف عن (مجموع الأصناف + التوصيل). النظام
                  يعتمد المبلغ المُحصَّل، لذا يُوزَّع الفرق على المنتجات ويرفع
                  أو يخفض سعر بيع الوحدة. غالباً السبب أن الكمية المسجّلة في
                  الطلب أقل من الكمية التي شُحنت فعلاً — وهذا يعني أن التكلفة
                  أقل من الحقيقة والمخزون أعلى من الحقيقة.
                </div>
                <div className="flex flex-col gap-2">
                  {inconsistentOrders.map((o) => (
                    <Link
                      key={o.id}
                      href={`/order/${o.id}`}
                      className="pa-warn-row"
                    >
                      <span className="flex-1 min-w-0">
                        <span className="font-bold">{o.items}</span>
                        <span className="pa-meta"> · {o.date}</span>
                      </span>
                      <span className="pa-meta whitespace-nowrap">
                        متوقع {formatCurrency(o.expected)} ← فعلي{" "}
                        {formatCurrency(o.actual)}
                      </span>
                      <span
                        className="font-extrabold whitespace-nowrap"
                        style={{ color: "var(--pa-warn-fg)" }}
                      >
                        {o.diff > 0 ? "+" : ""}
                        {formatCurrency(o.diff)}
                      </span>
                    </Link>
                  ))}
                </div>
              </>
            )}
          </div>
        )}

        {/* ── Insights ─────────────────────────────────────────────────── */}
        {insights.length > 0 && (
          <div className="pa-grid">
            {insights.map((ins) => (
              <div key={ins.label} className="pa-insight">
                <span
                  className="pa-dot"
                  style={{ background: ins.color }}
                  aria-hidden
                />
                <div className="flex flex-col gap-1 min-w-0">
                  <div className="pa-sub">{ins.label}</div>
                  <div className="pa-insight-value">{ins.value}</div>
                  <div className="pa-meta truncate">{ins.meta}</div>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* ── مبيعات الجملة — داخلة في الإجماليات، ومعروضة هنا منفصلة مع الذمم ── */}
        {wholesaleSummary && wholesaleSummary.orders > 0 && (
          <div className="pa-panel">
            <div className="pa-panel-title flex items-center justify-between gap-2 flex-wrap">
              <span>مبيعات الجملة في الفترة ({wholesaleSummary.orders} بيع)</span>
              <Link href="/admin/wholesale" className="pa-meta underline">صفحة الجملة</Link>
            </div>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-5 mt-2">
              {[
                { label: "الإيراد (بعد توصيلك)", value: wholesaleSummary.revenue },
                { label: "كلفة البضاعة", value: wholesaleSummary.cost },
                { label: "الربح", value: wholesaleSummary.profit, color: wholesaleSummary.profit >= 0 ? "var(--pa-green-value)" : "var(--pa-danger)" },
                { label: "الهامش", text: wholesaleSummary.revenue > 0 ? `${((wholesaleSummary.profit / wholesaleSummary.revenue) * 100).toFixed(1)}%` : "—" },
                { label: "ذمم غير محصّلة", value: wholesaleSummary.receivable, color: wholesaleSummary.receivable > 0 ? "var(--pa-danger)" : undefined },
              ].map((k) => (
                <div key={k.label} className="pa-detail-item">
                  <div className="pa-detail-label">{k.label}</div>
                  <div className="pa-detail-value" style={k.color ? { color: k.color } : undefined}>
                    {k.text ?? formatCurrency(k.value ?? 0)}
                  </div>
                </div>
              ))}
            </div>
            <div className="pa-meta mt-2">
              الجملة بلا مصاريف إعلانات، وتظهر منتجاتها في الجدول بصفوف منفصلة بشارة «جملة». الذمم جزء من الإيراد لكنها لم تُقبض بعد.
            </div>
          </div>
        )}

        {/* ── KPI row 1 + composition ──────────────────────────────────── */}
        <div>
          <div className="pa-section-title">ملخّص الإيرادات والتكاليف</div>
          <div className="pa-grid">
            <Kpi
              label={receivable > 0 ? "إجمالي المبيعات" : "إجمالي ما حُصِّل"}
              value={formatCurrency(collected)}
              meta={receivable > 0
                ? `من ${orderSummary.totalOrderCount} طلب — منها ${formatCurrency(receivable)} ذمم جملة لم تُقبض`
                : `من ${orderSummary.totalOrderCount} طلب مكتمل`}
            />
            <Kpi
              label="تكلفة التوصيل الفعلية"
              value={formatCurrency(deliveryCost)}
              meta={`بغداد: ${formatCurrency(orderSummary.baghdadActualShippingCost)} | غيرها: ${formatCurrency(orderSummary.othersActualShippingCost)}`}
            />
            <Kpi
              label="تكلفة البضاعة"
              value={formatCurrency(totals.cost)}
              meta={`${totals.qty} قطعة مباعة`}
            />
            <Kpi
              label="صافي الربح"
              value={formatCurrency(netProfit)}
              meta={`هامش الربح: ${margin.toFixed(1)}%`}
              emphasize
            />
          </div>

          <div className="mt-4">
            <div className="pa-comp-track">
              {composition.map((c) => (
                <div
                  key={c.label}
                  style={{
                    width: `${Math.max(0, c.pct)}%`,
                    background: c.color,
                  }}
                />
              ))}
            </div>
            <div className="flex gap-4 flex-wrap mt-2">
              {composition.map((c) => (
                <div
                  key={c.label}
                  className="flex items-center gap-1.5 pa-meta"
                >
                  <span
                    className="pa-legend-dot"
                    style={{ background: c.color }}
                    aria-hidden
                  />
                  {c.label} · {c.pct.toFixed(1)}%
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* ── Expenses (editable) ──────────────────────────────────────── */}
        <div>
          <div className="pa-section-title flex items-center justify-between gap-2 flex-wrap">
            <span>
              المصاريف{" "}
              <span className="font-normal pa-meta">
                — القيم من قاعدة البيانات؛ يمكنك تعديلها مؤقتاً لتجربة سيناريو
                (لا تُحفظ)
              </span>
            </span>
            <ProfitExportButton
              productStats={productStats}
              adByProduct={Array.from(adByProduct).map(
                ([productId, amount]) => {
                  const p = productStats.find((x) => x.productId === productId && x.channel !== "wholesale");
                  return { productId, name: p?.name ?? "", amount };
                },
              )}
              from={exportContext.from}
              to={exportContext.to}
              summary={exportContext.summary}
              totals={totals}
              adsExpense={adsExpense}
              opexExpense={opexExpense}
              trueNetProfit={realProfit}
            />
          </div>
          <div className="pa-grid">
            <div className="pa-kpi">
              <div className="pa-kpi-label">مصاريف الإعلانات</div>
              <ExpenseInput
                value={adsExpense}
                onChange={setAdsExpense}
                label="مصاريف الإعلانات"
              />
              <div className="pa-meta flex items-center gap-2">
                <span>{expenses.adByProduct.length} منتج معلن</span>
                <Link
                  href="/admin/expenses"
                  className="text-primary hover:underline"
                >
                  إدارة الصرف ←
                </Link>
              </div>
            </div>

            <div className="pa-kpi">
              <div className="pa-kpi-label">المصاريف التشغيلية</div>
              <ExpenseInput
                value={opexExpense}
                onChange={setOpexExpense}
                label="المصاريف التشغيلية"
              />
              <div className="pa-meta">
                {expenses.expenseByCategory.length} تصنيف
              </div>
            </div>

            <Kpi
              label="منها مستورد من Meta"
              value={formatCurrency(importedAdTotalIQD)}
              meta={replacedManualTotal > 0
                ? `ضمن إجمالي الإعلانات؛ لا يُخصم مرة ثانية. استُبعد ${formatCurrency(replacedManualTotal)} من الإدخال اليدوي المتداخل لمنع التكرار.`
                : "ضمن إجمالي الإعلانات؛ لا يُخصم مرة ثانية."}
            />
            <Kpi
              label="صافي الربح الحقيقي"
              value={formatCurrency(realProfit)}
              meta={`هامش حقيقي: ${realMargin.toFixed(1)}%`}
              emphasize
            />
          </div>
        </div>

        {/* ── Low margin alert ─────────────────────────────────────────── */}
        {lowMarginProducts.length > 0 && (
          <div className="pa-alert">
            <div className="flex items-center gap-2.5">
              <span className="pa-alert-icon" aria-hidden>
                <AlertTriangle className="w-3.5 h-3.5" />
              </span>
              <div className="pa-alert-title">
                تنبيه: منتجات بهامش ربح منخفض (أقل من 15%)
              </div>
            </div>
            <div className="flex flex-col gap-2 mt-2.5">
              {lowMarginProducts.map((p) => (
                <div
                  key={rowKey(p)}
                  className="flex justify-between text-sm px-8"
                  style={{ color: "var(--pa-text-primary)" }}
                >
                  <span>{p.name}</span>
                  <span
                    className="font-extrabold"
                    style={{ color: "var(--pa-danger)" }}
                  >
                    هامش {marginOf(p).toFixed(1)}%
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* ── Chart ────────────────────────────────────────────────────── */}
        <div className="pa-panel">
          <div className="flex items-start justify-between flex-wrap gap-4">
            <div>
              <div className="pa-panel-title">
                {chartMeta[chartMetric].title}
              </div>
              <div className="pa-sub">{chartMeta[chartMetric].sub}</div>
            </div>
            {comparisonBadges.length > 0 && (
              <div className="flex gap-2.5 flex-wrap">
                {comparisonBadges.map((c) => {
                  const up = (c.delta ?? 0) >= 0;
                  return (
                    <div
                      key={c.label}
                      className="rounded-[10px] px-3 py-2"
                      style={{
                        background: "var(--pa-bg-page)",
                        border: "1px solid var(--pa-border)",
                      }}
                    >
                      <div className="pa-meta">{c.label}</div>
                      <div
                        className="text-sm font-extrabold"
                        style={{
                          color:
                            c.delta === null
                              ? "var(--pa-text-muted)"
                              : up
                                ? "var(--pa-green-value)"
                                : "var(--pa-danger)",
                        }}
                      >
                        {c.delta === null
                          ? "—"
                          : `${up ? "▲" : "▼"} ${Math.abs(c.delta).toFixed(1)}${
                              c.isPoints ? " نقطة" : "%"
                            }`}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="flex gap-2 mt-4 flex-wrap">
            {(
              [
                ["profit", "صافي الربح"],
                ["revenue", "الإيراد"],
                ["orders", "الطلبات"],
              ] as [ChartMetric, string][]
            ).map(([key, label]) => (
              <button
                key={key}
                onClick={() => setChartMetric(key)}
                className={`pa-tab ${chartMetric === key ? "pa-tab--active" : ""}`}
              >
                {label}
              </button>
            ))}
          </div>

          {chart ? (
            <div className="mt-3.5 pa-chart-wrap">
              {hoverIdx !== null && (
                <div
                  className="pa-tooltip"
                  style={{
                    // Clamped so the bubble stays inside the panel at the two
                    // ends of the axis, where it is centred on x=0 / x=max.
                    left: `${Math.min(
                      90,
                      Math.max(10, (chart.xs[hoverIdx] / chart.W) * 100),
                    )}%`,
                  }}
                >
                  <div className="pa-tooltip-date">
                    {(() => {
                      const [, m, d] = chart.dates[hoverIdx].split("-");
                      return `${d}/${m}`;
                    })()}
                  </div>
                  <div className="pa-tooltip-value">
                    {formatChartValue(chart.values[hoverIdx])}
                  </div>
                </div>
              )}
              <svg
                viewBox={`0 0 ${chart.W} ${chart.H}`}
                style={{ width: "100%", height: 240, display: "block" }}
                role="img"
                aria-label={chartMeta[chartMetric].title}
                onMouseMove={(e) => pickHoverIndex(e.clientX, e.currentTarget)}
                onMouseLeave={() => setHoverIdx(null)}
                onTouchStart={(e) =>
                  pickHoverIndex(e.touches[0].clientX, e.currentTarget)
                }
                onTouchMove={(e) =>
                  pickHoverIndex(e.touches[0].clientX, e.currentTarget)
                }
                onTouchEnd={() => setHoverIdx(null)}
              >
                <defs>
                  <linearGradient id="paAreaGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop
                      offset="0%"
                      stopColor="oklch(0.72 0.15 155)"
                      stopOpacity="0.35"
                    />
                    <stop
                      offset="100%"
                      stopColor="oklch(0.72 0.15 155)"
                      stopOpacity="0"
                    />
                  </linearGradient>
                </defs>
                {[0, 1, 2, 3].map((i) => {
                  const y = 20 + i * ((chart.H - 40) / 3);
                  return (
                    <line
                      key={i}
                      x1="0"
                      x2={chart.W}
                      y1={y}
                      y2={y}
                      stroke="var(--pa-grid-line)"
                      strokeWidth="1"
                    />
                  );
                })}
                {chart.isLine ? (
                  <>
                    <path d={chart.areaPath} fill="url(#paAreaGrad)" />
                    <path
                      d={chart.linePath}
                      fill="none"
                      stroke="oklch(0.72 0.15 155)"
                      strokeWidth="3"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                    {chart.coords.length > 0 && (
                      <circle
                        cx={chart.coords[chart.coords.length - 1].x}
                        cy={chart.coords[chart.coords.length - 1].y}
                        r="5"
                        fill="oklch(0.72 0.15 155)"
                        stroke="var(--pa-bg-panel)"
                        strokeWidth="3"
                      />
                    )}
                  </>
                ) : (
                  chart.bars.map((b, i) => (
                    <rect
                      key={i}
                      x={b.x}
                      y={b.y}
                      width={b.w}
                      height={b.h}
                      rx="3"
                      fill="oklch(0.72 0.15 155)"
                      opacity={hoverIdx === null || hoverIdx === i ? 1 : 0.45}
                    />
                  ))
                )}

                {/* Hover indicator */}
                {hoverIdx !== null && (
                  <g pointerEvents="none">
                    <line
                      x1={chart.xs[hoverIdx]}
                      x2={chart.xs[hoverIdx]}
                      y1={12}
                      y2={chart.H - 20}
                      stroke="var(--pa-text-muted)"
                      strokeWidth="1"
                      strokeDasharray="4 4"
                    />
                    <circle
                      cx={chart.xs[hoverIdx]}
                      cy={chart.ys[hoverIdx]}
                      r="5"
                      fill="oklch(0.72 0.15 155)"
                      stroke="var(--pa-bg-panel)"
                      strokeWidth="3"
                    />
                  </g>
                )}
              </svg>
              {/* dir="ltr" is required: the SVG plots the oldest day at x=0
                  (visually left) regardless of direction, but inside dir="rtl"
                  a flex row lays its first child out on the RIGHT — which would
                  put the oldest label at the newest end of the chart. */}
              <div className="flex justify-between mt-2" dir="ltr">
                {chart.labels.map((l, i) => (
                  <span key={i} className="pa-meta" style={{ fontSize: 11 }}>
                    {l}
                  </span>
                ))}
              </div>
            </div>
          ) : (
            <div className="pa-sub py-10 text-center">
              لا توجد بيانات لعرضها في هذه الفترة
            </div>
          )}
        </div>

        {/* ── Orders distribution ──────────────────────────────────────── */}
        <div>
          <div className="pa-section-title">توزيع الطلبات والتوصيل</div>
          <div className="pa-grid-wide">
            <DistributionCard
              title="طلبات بغداد"
              orders={orderSummary.baghdadOrderCount}
              total={orderSummary.totalOrderCount}
              cost={orderSummary.baghdadActualShippingCost}
              color="var(--pa-green)"
            />
            <DistributionCard
              title="طلبات باقي المحافظات"
              orders={orderSummary.othersOrderCount}
              total={orderSummary.totalOrderCount}
              cost={orderSummary.othersActualShippingCost}
              color="var(--pa-grey-blue)"
            />
            <div className="pa-panel">
              <div className="pa-panel-title">إجمالي تكلفة التوصيل</div>
              <div className="pa-big-value">{formatCurrency(deliveryCost)}</div>
              <div className="pa-sub">
                مُدمجة ضمن الإيراد الصافي للمنتجات ولا تُحتسب مرة أخرى
              </div>
            </div>
          </div>
        </div>

        {/* ── Revenue share donut ──────────────────────────────────────── */}
        {donut.items.length > 0 && (
          <div>
            <div className="pa-section-title">توزيع الإيراد على المنتجات</div>
            <div className="pa-panel flex items-center gap-8 flex-wrap">
              <div className="pa-donut-wrap">
                <div
                  className="pa-donut"
                  style={{ background: donut.gradient }}
                  aria-hidden
                />
                <div className="pa-donut-hole">
                  <div className="text-[15px] font-extrabold">
                    {formatCurrency(totals.revenue)}
                  </div>
                  <div className="pa-meta" style={{ fontSize: 11 }}>
                    إجمالي الإيراد الصافي
                  </div>
                </div>
              </div>
              <div className="flex-1 min-w-[240px] grid gap-2.5 grid-cols-[repeat(auto-fit,minmax(200px,1fr))]">
                {donut.items.map((d) => (
                  <div key={d.name} className="flex items-center gap-2.5">
                    <span
                      className="pa-legend-dot"
                      style={{ background: d.color }}
                      aria-hidden
                    />
                    <div className="flex-1 min-w-0">
                      <div className="text-[13px] font-bold truncate">
                        {d.name}
                      </div>
                      <div className="pa-meta" style={{ fontSize: 11 }}>
                        {formatCurrency(d.revenue)} · {d.pct.toFixed(0)}%
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* ── Products table ───────────────────────────────────────────── */}
        <div>
          <div className="flex items-baseline justify-between flex-wrap gap-2">
            <div className="pa-section-title">تفصيل المنتجات</div>
            <div className="pa-sub">
              الإيراد = ما حُصِّل − تكلفة التوصيل الفعلية، موزَّع نسبياً
              {fefoActive && " · التكلفة محسوبة حسب الدفعات (الأقدم أولاً)"}
            </div>
          </div>

          <div className="flex items-center justify-between gap-3 flex-wrap mb-3">
            <input
              type="text"
              className="pa-search"
              placeholder="بحث عن منتج…"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              aria-label="بحث عن منتج"
            />
            <div className="flex items-center gap-2 flex-wrap">
              {fefoActive && fefoFallbackQty > 0 && (
                <span className="pa-badge pa-badge--danger">
                  {fefoFallbackQty} قطعة بلا دفعة (تكلفة أساسية)
                </span>
              )}
              <div className="pa-sub">
                {visibleProducts.length} من {ranked.length} منتج
              </div>
            </div>
          </div>

          <div className="pa-table-wrap">
            <table className="pa-table" style={{ minWidth: 1220 }}>
              <thead>
                <tr>
                  <th>#</th>
                  <th
                    className="pa-th-sort"
                    style={{ textAlign: "right" }}
                    onClick={() => toggleSort("name")}
                  >
                    المنتج {sortArrow("name")}
                  </th>
                  <th className="pa-th-sort" onClick={() => toggleSort("qty")}>
                    الكمية {sortArrow("qty")}
                  </th>
                  <th>الراجع</th>
                  <th
                    className="pa-th-sort"
                    onClick={() => toggleSort("revenue")}
                  >
                    الإيراد الصافي {sortArrow("revenue")}
                  </th>
                  <th>تكلفة البضاعة</th>
                  <th
                    className="pa-th-sort"
                    onClick={() => toggleSort("profit")}
                  >
                    صافي الربح {sortArrow("profit")}
                  </th>
                  <th
                    className="pa-th-sort"
                    onClick={() => toggleSort("margin")}
                  >
                    هامش الربح {sortArrow("margin")}
                  </th>
                  <th>مصاريف الإعلان</th>
                  <th>إعلان / طلب</th>
                  <th>الربح بعد الإعلان</th>
                  <th>هامش بعد الإعلان</th>
                  <th>% من الربح</th>
                </tr>
              </thead>
              <tbody>
                {visibleProducts.length === 0 ? (
                  <tr>
                    <td colSpan={colSpan} className="py-12">
                      لا توجد نتائج
                    </td>
                  </tr>
                ) : (
                  visibleProducts.map((p) => {
                    const m = marginOf(p);
                    const adCost = adOf(p);
                    // مصدر الصرف: مستورد من Meta إن كان للمنتج صفوف AdSpendDaily
                    // في هذه الفترة (expensed المنتج الموجود في importedMap).
                    const adCostSource = importedProductIds.has(p.productId)
                      ? "meta"
                      : "manual";
                    const profitAfterAds = p.totalProfit - adCost;
                    // «هامش بعد الإعلان» = الربح بعد الإعلان ÷ تكلفة البضاعة
                    // (لا الإيراد) — بطلب المالك.
                    const marginAfterAds =
                      p.totalCost > 0
                        ? (profitAfterAds / p.totalCost) * 100
                        : 0;
                    // «% من الربح» = حصة المنتج من الربح الكلي لجميع المنتجات
                    // (صافي الربح قبل المصاريف) — بطلب المالك. المنتجات ذات
                    // الربح السالب تُحتسب ضمن البسط كما هي (قد تجعل النسب تتجاوز 100%).
                    const share =
                      totals.profit != 0
                        ? (p.totalProfit / totals.profit) * 100
                        : 0;
                    const isOpen = expandedId === rowKey(p);
                    const rankClass =
                      p.rank === 1
                        ? "pa-rank--gold"
                        : p.rank === 2
                          ? "pa-rank--silver"
                          : p.rank === 3
                            ? "pa-rank--bronze"
                            : "";
                    return (
                      <Fragment key={rowKey(p)}>
                        <tr
                          className={`pa-row ${isOpen ? "pa-row--expanded" : ""}`}
                          onClick={() =>
                            setExpandedId(isOpen ? null : rowKey(p))
                          }
                        >
                          <td>
                            <span className={`pa-rank ${rankClass}`}>
                              {p.rank}
                            </span>
                          </td>
                          <td className="pa-name-cell">
                            <span className="inline-flex items-center gap-1.5">
                              {isOpen ? (
                                <ChevronDown className="w-3.5 h-3.5 opacity-60" />
                              ) : (
                                <ChevronLeft className="w-3.5 h-3.5 opacity-60" />
                              )}
                              {p.name}
                              {p.channel === "wholesale" && (
                                <span className="pa-badge" style={{ background: "oklch(0.72 0.14 230 / 0.15)", color: "oklch(0.5 0.12 230)" }}>جملة</span>
                              )}
                            </span>
                          </td>
                          <td>{p.totalQty}</td>
                          <td>
                            {p.returnedQty > 0 ? (
                              <span style={{ color: "var(--pa-danger)" }}>
                                {p.returnedQty} (
                                {(
                                  (p.returnedQty /
                                    (p.totalQty + p.returnedQty)) *
                                  100
                                ).toFixed(1)}
                                %)
                              </span>
                            ) : (
                              "—"
                            )}
                          </td>
                          <td>{formatCurrency(p.totalRevenue)}</td>
                          <td>{formatCurrency(p.totalCost)}</td>
                          <td className="pa-profit-cell">
                            {formatCurrency(p.totalProfit)}
                          </td>
                          <td>
                            <span
                              className={`pa-badge ${m >= 15 ? "pa-badge--green" : "pa-badge--danger"}`}
                            >
                              {m.toFixed(1)}%
                            </span>
                          </td>
                          {/* Ad columns stay visible even with no ad spend, so
                              the table shape never shifts; they read "—" until a
                              campaign covers the product. */}
                          <td>
                            {adCost > 0 ? (
                              <span className="inline-flex items-center gap-1.5">
                                {formatCurrency(adCost)}
                                {adCostSource === "meta" && (
                                  <span
                                    className="text-[9px] rounded-[10px] border px-1.5 py-0.5 text-muted-foreground"
                                    title="صرف Meta المستورد فعلياً — لهذا المنتج في هذه الفترة"
                                  >
                                    Meta
                                  </span>
                                )}
                              </span>
                            ) : (
                              "—"
                            )}
                          </td>
                          <td>
                            {adCost > 0 && p.orderCount > 0
                              ? formatCurrency(adCost / p.orderCount)
                              : "—"}
                          </td>
                          <td
                            style={
                              adCost > 0
                                ? {
                                    color:
                                      profitAfterAds >= 0
                                        ? "var(--pa-green-value)"
                                        : "var(--pa-danger)",
                                    fontWeight: 700,
                                  }
                                : undefined
                            }
                          >
                            {adCost > 0 ? formatCurrency(profitAfterAds) : "—"}
                          </td>
                          <td>
                            {adCost > 0 ? (
                              <span
                                className={`pa-badge ${marginAfterAds >= 15 ? "pa-badge--green" : "pa-badge--danger"}`}
                              >
                                {marginAfterAds.toFixed(1)}%
                              </span>
                            ) : (
                              "—"
                            )}
                          </td>
                          <td>
                            <div className="flex items-center gap-2 justify-center">
                              <div className="pa-bar-track--sm">
                                <div
                                  className="pa-bar-fill"
                                  style={{
                                    width: `${Math.min(share, 100)}%`,
                                    background:
                                      share > 25
                                        ? "var(--pa-danger)"
                                        : "var(--pa-green)",
                                  }}
                                />
                              </div>
                              <span className="min-w-[32px]">
                                {share.toFixed(1)}%
                              </span>
                            </div>
                          </td>
                        </tr>
                        {isOpen && (
                          <tr>
                            <td colSpan={colSpan} className="pa-detail-cell">
                              <ProductDetail
                                productId={p.productId}
                                since={exportContext.from}
                                until={exportContext.to}
                                product={p}
                                adCost={adCost}
                                campaigns={p.channel === "wholesale" ? [] : campaignsByProduct?.[p.productId] ?? []}
                              />
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })
                )}
              </tbody>
              <tfoot>
                <tr>
                  <td>—</td>
                  <td style={{ textAlign: "right" }}>المجموع</td>
                  <td>{totals.qty}</td>
                  <td>
                    {totals.returned > 0
                      ? `${totals.returned} (${(
                          (totals.returned / (totals.qty + totals.returned)) *
                          100
                        ).toFixed(1)}%)`
                      : "—"}
                  </td>
                  <td>{formatCurrency(totals.revenue)}</td>
                  <td>{formatCurrency(totals.cost)}</td>
                  <td style={{ color: "var(--pa-green-value)" }}>
                    {formatCurrency(netProfit)}
                  </td>
                  <td>{margin.toFixed(1)}%</td>
                  <td>{adsActive ? formatCurrency(adsExpense) : "—"}</td>
                  <td>—</td>
                  <td
                    style={
                      adsActive ? { color: "var(--pa-green-value)" } : undefined
                    }
                  >
                    {adsActive ? formatCurrency(netProfit - adsExpense) : "—"}
                  </td>
                  <td>
                    {adsActive && totals.cost > 0
                      ? `${(((netProfit - adsExpense) / totals.cost) * 100).toFixed(1)}%`
                      : "—"}
                  </td>
                  <td>{totals.profit != 0 ? "100%" : "—"}</td>
                </tr>
              </tfoot>
            </table>
          </div>
          <div className="pa-meta mt-2.5 px-1">
            {adsActive
              ? "مصاريف الإعلان موزّعة على المنتجات حسب حملات الإعلان الفعلية."
              : "لا توجد مصاريف إعلان في هذه الفترة — أدخل مبلغاً أعلاه لعرض أعمدة تحليل الإعلان."}
          </div>
        </div>
      </div>

      {/* ── Sticky summary footer ──────────────────────────────────────── */}
      <div className="pa-footer pa-no-print">
        <div className="w-full flex items-center justify-between gap-4 flex-wrap">
          <div className="flex gap-7 flex-wrap">
            <div>
              <div className="pa-footer-label">{receivable > 0 ? "إجمالي المبيعات (منها ذمم)" : "إجمالي ما حُصِّل"}</div>
              <div className="pa-footer-value">{formatCurrency(collected)}</div>
            </div>
            <div>
              <div className="pa-footer-label">
                إجمالي التكاليف (توصيل + بضاعة + مصاريف)
              </div>
              <div className="pa-footer-value">
                {formatCurrency(deliveryCost + totals.cost + allExpenses)}
              </div>
            </div>
            <div>
              <div className="pa-footer-label">صافي الربح الحقيقي</div>
              <div
                className="pa-footer-value"
                style={{ color: "var(--pa-green-value)" }}
              >
                {formatCurrency(realProfit)}
              </div>
            </div>
            <div>
              <div className="pa-footer-label">هامش الربح الحقيقي</div>
              <div
                className="pa-footer-value"
                style={{ color: "var(--pa-green-value)" }}
              >
                {realMargin.toFixed(1)}%
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

// ── Small presentational helpers ───────────────────────────────────────────

const GROUPED = new Intl.NumberFormat("en-US");

/**
 * Editable expense figure, presented like the read-only KPI values beside it:
 * grouped digits followed by the currency. The value is held in thousands —
 * the unit every amount on this page uses — but shown and typed in full dinars,
 * so the tile no longer reads "3547" above "3,547,000 د.ع".
 *
 * Separators are dropped while the field has focus: editing a string the
 * component keeps re-grouping fights the caret, and bare digits are what a
 * numeric field is expected to accept.
 */
function ExpenseInput({
  value,
  onChange,
  label,
}: {
  value: number;
  onChange: (next: number) => void;
  label: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const dinars = Math.round(value * 1000);
  const text = draft ?? GROUPED.format(dinars);

  return (
    <div className="pa-expense-field">
      <input
        type="text"
        inputMode="numeric"
        dir="ltr"
        className="pa-expense-input"
        // Fallback for browsers without `field-sizing: content`, so the
        // currency stays beside the number instead of across the tile.
        size={Math.max(text.length, 1)}
        value={text}
        aria-label={label}
        onFocus={() => setDraft(String(dinars))}
        onBlur={() => setDraft(null)}
        onChange={(e) => {
          const digits = e.target.value.replace(/\D/g, "");
          setDraft(digits);
          onChange(digits === "" ? 0 : Number(digits) / 1000);
        }}
      />
      <span className="pa-expense-unit">د.ع</span>
    </div>
  );
}

function Kpi({
  label,
  value,
  meta,
  emphasize,
}: {
  label: string;
  value: string;
  meta: string;
  emphasize?: boolean;
}) {
  return (
    <div className={`pa-kpi ${emphasize ? "pa-kpi--emph" : ""}`}>
      <div className="pa-kpi-label">{label}</div>
      <div className="pa-kpi-value">{value}</div>
      <div className="pa-meta">{meta}</div>
    </div>
  );
}

/** لوحة تفاصيل المنتج عند فتح صفّه: اقتصاديات الوحدة، الكميات، وحملاته. */
/** ألوان حالات الطلبات الفعلية — نفس ترتيب ولغة بطاقات الأداء في صفحة التسويق. */
const ORDER_STATES: { key: keyof RealOrders; label: string; color: string }[] = [
  { key: "home", label: "الرئيسية", color: "oklch(0.68 0.14 230)" },
  { key: "pending", label: "معلق", color: "oklch(0.75 0.15 75)" },
  { key: "completed", label: "مكتمل", color: "var(--pa-green)" },
  { key: "returned", label: "راجع", color: "var(--pa-danger)" },
  { key: "returnReceived", label: "استلام مرتجع", color: "oklch(0.6 0.17 300)" },
];

// نتائج محمّلة سابقاً (منتج + فترة) — فتح الصف وإغلاقه لا يعيد الجلب من Meta.
const campaignOrdersCache = new Map<string, CampaignOrdersResult>();

/** طلبات الحملة: العدد وشريط الحالات، مع حالات التحميل والفشل. */
function CampaignOrders({ orders, loading }: { orders: RealOrders | null | undefined; loading: boolean }) {
  if (loading) return <span className="pa-pd-skel" aria-label="جارٍ العدّ" />;
  if (!orders) return <span className="pa-pd-muted" title="تعذّر جلب أوقات تشغيل الحملة من Meta">—</span>;
  const total = ORDER_STATES.reduce((n, st) => n + orders[st.key], 0);
  if (total === 0) return <span className="pa-pd-muted">0</span>;
  const present = ORDER_STATES.filter((st) => orders[st.key] > 0);
  return (
    <span
      className="pa-pd-orders"
      title={present.map((st) => `${st.label}: ${orders[st.key]}`).join(" · ")}
    >
      <b>{total}</b>
      <span className="pa-pd-ostack">
        {present.map((st) => (
          <span key={st.key} style={{ width: `${(orders[st.key] / total) * 100}%`, background: st.color }} />
        ))}
      </span>
    </span>
  );
}

function ProductDetail({
  productId,
  since,
  until,
  product: p,
  adCost,
  campaigns,
}: {
  productId: string;
  since: string;
  until: string;
  product: { totalQty: number; returnedQty: number; totalRevenue: number; totalCost: number; totalProfit: number };
  adCost: number;
  campaigns: { campaignId: string; campaignName: string; amount: number; days: number }[];
}) {
  const per = (v: number) => (p.totalQty > 0 ? v / p.totalQty : 0);
  const price = per(p.totalRevenue);
  const unitCost = per(p.totalCost);
  const unitProfit = per(p.totalProfit);
  const unitAd = per(adCost);
  const unitNet = unitProfit - unitAd;
  // تقسيم سعر الوحدة: تكلفة + إعلان + صافٍ (أو خسارة إن تجاوزت التكاليف السعر).
  const pct = (v: number) => (price > 0 ? Math.max(0, Math.min(100, (v / price) * 100)) : 0);
  const shipped = p.totalQty + p.returnedQty;
  const returnRate = shipped > 0 ? (p.returnedQty / shipped) * 100 : 0;
  const campTotal = campaigns.reduce((s, c) => s + c.amount, 0);
  const campDays = campaigns.reduce((s, c) => s + c.days, 0);
  const sorted = [...campaigns].sort((a, b) => b.amount - a.amount);

  // الطلبات الفعلية لكل حملة أثناء تشغيلها — تُجلب عند فتح الصف فقط (طلبات Meta).
  const cacheKey = `${productId}:${since}:${until}`;
  const [result, setResult] = useState<CampaignOrdersResult | null>(
    () => campaignOrdersCache.get(cacheKey) ?? null,
  );
  const [ordersFailed, setOrdersFailed] = useState(false);
  const idsKey = sorted.map((c) => c.campaignId).join(",");
  useEffect(() => {
    if (!idsKey || campaignOrdersCache.has(cacheKey)) return;
    let alive = true;
    getCampaignRealOrders({ productId, campaignIds: idsKey.split(","), since, until })
      .then((r) => {
        campaignOrdersCache.set(cacheKey, r);
        if (alive) setResult(r);
      })
      .catch(() => alive && setOrdersFailed(true));
    return () => {
      alive = false;
    };
  }, [cacheKey, idsKey, productId, since, until]);
  const orders = result?.campaigns ?? null;
  const summary = result?.summary ?? null;
  const ordersLoading = !result && !ordersFailed;
  const sumOf = (o: RealOrders) => ORDER_STATES.reduce((n, st) => n + o[st.key], 0);
  const presentStates = orders
    ? ORDER_STATES.filter(
        (st) =>
          Object.values(orders).some((o) => o && o[st.key] > 0) || (summary?.outside[st.key] ?? 0) > 0,
      )
    : [];
  const recon = summary && {
    total: sumOf(summary.total),
    inside: sumOf(summary.inside),
    outside: sumOf(summary.outside),
    overlap: summary.overlap,
    column: Object.values(result!.campaigns).reduce((n, o) => n + (o ? sumOf(o) : 0), 0),
  };

  return (
    <div className="pa-pd">
      <div className="pa-pd-top">
        {/* اقتصاديات الوحدة */}
        <section className="pa-pd-card">
          <header className="pa-pd-head">
            <span>اقتصاديات الوحدة</span>
            <span className="pa-pd-sub">متوسط لكل قطعة مباعة</span>
          </header>
          <div className="pa-pd-units">
            <UnitStat label="سعر البيع (صافي)" value={formatCurrency(price)} />
            <UnitStat label="تكلفة البضاعة" value={formatCurrency(unitCost)} tone="muted" />
            <UnitStat label="الربح قبل الإعلان" value={formatCurrency(unitProfit)} tone="green" />
            {adCost > 0 && (
              <UnitStat
                label="الربح بعد الإعلان"
                value={formatCurrency(unitNet)}
                tone={unitNet >= 0 ? "green" : "danger"}
                hint={`إعلان ${formatCurrency(unitAd)} للقطعة`}
              />
            )}
          </div>
          {price > 0 && (
            <div className="pa-pd-split" aria-label="توزيع سعر الوحدة">
              <div className="pa-pd-split-bar">
                <span style={{ width: `${pct(unitCost)}%`, background: "var(--pa-grey-blue)" }} />
                {adCost > 0 && <span style={{ width: `${pct(unitAd)}%`, background: "var(--pa-blue)" }} />}
                <span style={{ width: `${pct(adCost > 0 ? unitNet : unitProfit)}%`, background: "var(--pa-green)" }} />
              </div>
              <div className="pa-pd-legend">
                <Legend color="var(--pa-grey-blue)" label="بضاعة" value={pct(unitCost)} />
                {adCost > 0 && <Legend color="var(--pa-blue)" label="إعلان" value={pct(unitAd)} />}
                <Legend
                  color={(adCost > 0 ? unitNet : unitProfit) >= 0 ? "var(--pa-green)" : "var(--pa-danger)"}
                  label="صافي"
                  value={price > 0 ? ((adCost > 0 ? unitNet : unitProfit) / price) * 100 : 0}
                />
              </div>
            </div>
          )}
        </section>

        {/* الكميات */}
        <section className="pa-pd-card">
          <header className="pa-pd-head">
            <span>الكميات</span>
            <span className="pa-pd-sub">داخل الفترة</span>
          </header>
          <div className="pa-pd-qty">
            <div>
              <div className="pa-detail-label">القطع المباعة</div>
              <div className="pa-pd-big">{p.totalQty.toLocaleString("en-US")}</div>
            </div>
            <div>
              <div className="pa-detail-label">الراجع</div>
              <div className="pa-pd-big" style={{ color: p.returnedQty > 0 ? "var(--pa-danger)" : undefined }}>
                {p.returnedQty.toLocaleString("en-US")}
              </div>
            </div>
          </div>
          <div className="pa-pd-rate">
            <div className="pa-pd-rate-row">
              <span>نسبة الراجع</span>
              <b style={{ color: returnRate > 15 ? "var(--pa-danger)" : "var(--pa-text-primary)" }}>
                {returnRate.toFixed(1)}%
              </b>
            </div>
            <div className="pa-pd-track">
              <span
                style={{
                  width: `${Math.min(returnRate, 100)}%`,
                  background: returnRate > 15 ? "var(--pa-danger)" : "var(--pa-grey-blue)",
                }}
              />
            </div>
          </div>
        </section>
      </div>

      {/* حملات هذا المنتج — من أين جاءت تكلفة الإعلان */}
      {sorted.length > 0 && (
        <section className="pa-pd-card">
          <header className="pa-pd-head">
            <span>
              حملات المنتج في الفترة <span className="pa-pd-count">{sorted.length}</span>
            </span>
            <span className="pa-pd-sub">
              {formatCurrency(campTotal)} · {campDays} يوم حملة
            </span>
          </header>

          {/* سطر المطابقة: من القطع إلى الطلبات إلى ما يخص الحملات وما لا يخصها */}
          {ordersLoading ? (
            <div className="pa-pd-recon">
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="pa-pd-recon-item">
                  <span className="pa-pd-skel" />
                </div>
              ))}
            </div>
          ) : (
            recon && (
              <>
                <div className="pa-pd-recon">
                  <ReconItem label="القطع المباعة" value={p.totalQty} hint="كميات الطلبات المكتملة" />
                  <ReconItem label="طلبات المنتج" value={recon.total} hint="كل الحالات الفعلية في الفترة" strong />
                  <ReconItem
                    label="أثناء الحملات"
                    value={recon.inside}
                    hint="وصلت وحملة واحدة على الأقل تصرف"
                    color="var(--pa-blue)"
                    share={recon.total > 0 ? recon.inside / recon.total : 0}
                  />
                  <ReconItem
                    label="خارج الحملات"
                    value={recon.outside}
                    hint="وصلت والحملات كلها مطفأة"
                    color="var(--pa-grey-blue)"
                    share={recon.total > 0 ? recon.outside / recon.total : 0}
                  />
                </div>
                <p className="pa-pd-recon-note">
                  مجموع عمود الطلبات <b>{recon.column}</b>
                  {recon.overlap > 0 ? (
                    <>
                      {" "}= {recon.inside} أثناء الحملات + <b>{recon.overlap}</b> معدودة في حملتين أو أكثر لتشغيلها في نفس
                      الوقت.
                    </>
                  ) : (
                    <> = عدد الطلبات أثناء الحملات (لا تداخل بين الحملات).</>
                  )}
                  {summary.partial && " تعذّر جلب أوقات بعض الحملات، فقد يظهر جزء من طلباتها خارج الحملات."}
                </p>
              </>
            )
          )}

          <div className="pa-pd-camps">
            <div className="pa-pd-camp pa-pd-camp--head">
              <span>#</span>
              <span>الحملة</span>
              <span>الأيام</span>
              <span>الطلبات</span>
              <span>الحصة من الصرف</span>
              <span>الصرف</span>
            </div>
            {sorted.map((c, i) => {
              const share = campTotal > 0 ? (c.amount / campTotal) * 100 : 0;
              return (
                <div key={c.campaignId} className="pa-pd-camp">
                  <span className="pa-pd-idx">{i + 1}</span>
                  <span className="pa-pd-name" title={c.campaignName}>
                    {c.campaignName}
                  </span>
                  <span className="pa-pd-days">{c.days} يوم</span>
                  <CampaignOrders orders={orders?.[c.campaignId]} loading={ordersLoading} />
                  <span className="pa-pd-share">
                    <span className="pa-pd-track">
                      <span style={{ width: `${share}%`, background: "var(--pa-blue)" }} />
                    </span>
                    <span className="pa-pd-share-num">{share.toFixed(0)}%</span>
                  </span>
                  <span className="pa-pd-amount">{formatCurrency(c.amount)}</span>
                </div>
              );
            })}
            {/* الطلبات التي لا تتبع لأي حملة */}
            {summary && (
              <div className="pa-pd-camp pa-pd-camp--outside">
                <span className="pa-pd-idx">—</span>
                <span className="pa-pd-name" title="طلبات وصلت في ساعات لم تكن فيها أي حملة لهذا المنتج تصرف">
                  طلبات خارج الحملات
                </span>
                <span className="pa-pd-days" />
                <CampaignOrders orders={summary.outside} loading={false} />
                <span className="pa-pd-share" />
                <span className="pa-pd-amount pa-pd-muted">بلا صرف</span>
              </div>
            )}
          </div>
          <div className="pa-pd-camp-foot">
            {presentStates.length > 0 && (
              <span className="pa-pd-legend" style={{ marginTop: 0 }}>
                {presentStates.map((st) => (
                  <span key={st.key} className="pa-pd-leg">
                    <i style={{ background: st.color }} />
                    {st.label}
                  </span>
                ))}
              </span>
            )}
            <span>
              الطلبات = طلبات المنتج التي وصلت أثناء تشغيل الحملة فعلاً (ساعات صرفها). حملتان تعملان في نفس الوقت
              تعدّان نفس الطلب، فلا تُجمع أرقامهما.
            </span>
          </div>
        </section>
      )}

      <p className="pa-pd-note">
        التكلفة محسوبة حسب الدفعات (الأقدم أولاً) — FIFO. الإيراد الصافي موزّع نسبياً بعد خصم تكلفة التوصيل الفعلية.
      </p>
    </div>
  );
}

function ReconItem({
  label,
  value,
  hint,
  strong,
  color,
  share,
}: {
  label: string;
  value: number;
  hint: string;
  strong?: boolean;
  color?: string;
  share?: number;
}) {
  return (
    <div className={`pa-pd-recon-item${strong ? " pa-pd-recon-item--strong" : ""}`}>
      <div className="pa-detail-label">{label}</div>
      <div className="pa-pd-recon-val">
        {value.toLocaleString("en-US")}
        {share != null && <span className="pa-pd-recon-pct">{Math.round(share * 100)}%</span>}
      </div>
      {share != null && (
        <span className="pa-pd-track" style={{ marginTop: 6 }}>
          <span style={{ width: `${share * 100}%`, background: color }} />
        </span>
      )}
      <div className="pa-pd-hint">{hint}</div>
    </div>
  );
}

function UnitStat({
  label,
  value,
  tone,
  hint,
}: {
  label: string;
  value: string;
  tone?: "green" | "danger" | "muted";
  hint?: string;
}) {
  const color =
    tone === "green"
      ? "var(--pa-green-value)"
      : tone === "danger"
        ? "var(--pa-danger)"
        : tone === "muted"
          ? "var(--pa-text-secondary)"
          : "var(--pa-text-primary)";
  return (
    <div className="pa-pd-unit">
      <div className="pa-detail-label">{label}</div>
      <div className="pa-pd-unit-val" style={{ color }}>
        {value}
      </div>
      {hint && <div className="pa-pd-hint">{hint}</div>}
    </div>
  );
}

function Legend({ color, label, value }: { color: string; label: string; value: number }) {
  return (
    <span className="pa-pd-leg">
      <i style={{ background: color }} />
      {label} <b>{value.toFixed(0)}%</b>
    </span>
  );
}

function DistributionCard({
  title,
  orders,
  total,
  cost,
  color,
}: {
  title: string;
  orders: number;
  total: number;
  cost: number;
  color: string;
}) {
  const pct = total > 0 ? (orders / total) * 100 : 0;
  return (
    <div className="pa-panel">
      <div className="flex items-center justify-between">
        <div className="pa-panel-title">{title}</div>
        <span className="pa-badge pa-badge--green">{pct.toFixed(0)}%</span>
      </div>
      <div className="pa-big-value">{orders} طلب</div>
      <div className="pa-bar-track">
        <div
          className="pa-bar-fill"
          style={{ width: `${pct}%`, background: color }}
        />
      </div>
      <div className="pa-sub">تكلفة توصيل: {formatCurrency(cost)}</div>
    </div>
  );
}
