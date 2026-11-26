"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, useTransition } from "react";
import {
  getAdInsights,
  getLinkableProducts,
  linkCampaignToProduct,
  setAdActive,
  setCampaignActive,
} from "@/lib/actions/insights.actions";
import { AppSelect } from "@/components/ui/app-select";
import {
  DATE_PRESETS,
  REAL_ORDER_STATUSES,
  type RealOrders,
  type AdInsightsResult,
  type AccountInsight,
  type AdInsightRow,
  type AdSetRow,
  type CampaignRow,
  type InsightsPeriod,
} from "@/lib/meta/insights";
import { Input } from "@/components/ui/input";
import { STRIPE_EDGE } from "./marketing-ui";
import { useToast } from "@/hooks/use-toast";
import {
  BarChart3,
  Loader2,
  AlertTriangle,
  ShoppingBag,
  MessageCircle,
  Wallet,
  ChevronDown,
  ChevronUp,
  Radio,
  Play,
  Pause,
  Layers,
  Clock3,
  XCircle,
  PauseCircle,
  Archive,
  Package,
  ShoppingCart,
  ExternalLink,
  CalendarRange,
  Filter,
} from "lucide-react";

function curLabel(code: string | null) {
  const c = (code || "").toUpperCase();
  if (c === "USD") return "$";
  if (c === "IQD") return "د.ع";
  return c || "";
}
/** مبالغ الإعلانات بالعملة الفعلية (بكسور — 4502.23). */
function money(amount: number, currency: string | null) {
  return `${amount.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })} ${curLabel(currency)}`;
}
/** كلفة النتيجة: null → «—» (لا كلفة مُحتسَبة، ليست صفراً). */
function cost(amount: number | null, currency: string | null) {
  return amount == null ? "—" : money(amount, currency);
}
function num(n: number) {
  return n.toLocaleString("en-US");
}

const STATUS_AR: Record<string, string> = {
  ACTIVE: "نشط",
  PAUSED: "موقوف",
  ADSET_PAUSED: "المجموعة موقوفة",
  CAMPAIGN_PAUSED: "الحملة موقوفة",
  ARCHIVED: "مؤرشف",
  DELETED: "محذوف",
  DISAPPROVED: "مرفوض",
  PENDING_REVIEW: "قيد المراجعة",
  IN_PROCESS: "قيد الإعداد",
  WITH_ISSUES: "بها مشكلة",
};

/** تصنيف حالة الإعلان في مجموعات يفهمها المالك بنظرة واحدة. */
export type HealthFilter = "all" | "active" | "attention" | "rejected" | "paused";
export type InsightsHealth = "running" | "problem" | "idle" | null;

/** حملة موقوفة لم تصرف شيئاً في الفترة — كل إعلاناتها موقوفة (أو بلا إعلانات). */
function isIdleCampaign(c: CampaignRow): boolean {
  return c.spend === 0 && c.ads.every((ad) => bucketOf(ad.status) === "paused");
}

export function bucketOf(status: string): Exclude<HealthFilter, "all"> {
  if (status === "ACTIVE") return "active";
  if (status === "DISAPPROVED") return "rejected";
  if (["WITH_ISSUES", "PENDING_REVIEW", "IN_PROCESS"].includes(status))
    return "attention";
  return "paused";
}

/** شرائح التصفية السريعة بألوان دالة على الحالة. */
const HEALTH_BUCKETS: {
  key: Exclude<HealthFilter, "all">;
  label: string;
  dot: string;
  on: string;
}[] = [
  {
    key: "active",
    label: "نشطة الآن",
    dot: "bg-green-500",
    on: "border-green-400 dark:border-green-800 bg-green-50 dark:bg-green-950/30 ring-1 ring-green-400/40",
  },
  {
    key: "attention",
    label: "بحاجة متابعة",
    dot: "bg-amber-500",
    on: "border-amber-400 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 ring-1 ring-amber-400/40",
  },
  {
    key: "rejected",
    label: "مرفوضة",
    dot: "bg-red-500",
    on: "border-red-400 dark:border-red-800 bg-red-50 dark:bg-red-950/30 ring-1 ring-red-400/40",
  },
  {
    key: "paused",
    label: "موقوفة",
    dot: "bg-muted-foreground/50",
    on: "border-muted-foreground/40 bg-muted ring-1 ring-muted-foreground/20",
  },
];

/** حكم الحالة تحت اسم الإعلان — نص ولون وأيقونة. */
function verdictFor(status: string): {
  text: string;
  cls: string;
  Icon: React.ComponentType<{ className?: string }>;
} {
  if (status === "ACTIVE")
    return {
      text: "تعمل الآن وتُعرض للجمهور",
      cls: "text-green-600 dark:text-green-400",
      Icon: Radio,
    };
  if (status === "PENDING_REVIEW" || status === "IN_PROCESS")
    return {
      text: "بانتظار مراجعة Meta قبل العرض",
      cls: "text-amber-600 dark:text-amber-500",
      Icon: Clock3,
    };
  if (status === "WITH_ISSUES")
    return {
      text: "متوقفة — بها مشكلة يجب حلها",
      cls: "text-amber-600 dark:text-amber-500",
      Icon: AlertTriangle,
    };
  if (status === "DISAPPROVED")
    return {
      text: "فشل الإعلان — رفضته Meta",
      cls: "text-red-600 dark:text-red-400",
      Icon: XCircle,
    };
  if (status === "ARCHIVED" || status === "DELETED")
    return {
      text: STATUS_AR[status] || status,
      cls: "text-muted-foreground",
      Icon: Archive,
    };
  return {
    text: "موقوفة — لا تُعرض للجمهور حالياً",
    cls: "text-muted-foreground",
    Icon: PauseCircle,
  };
}

/**
 * ربط الحملة بمنتج من البطاقة: الفترة المعروضة (لعدّ الطلبات الفعلية بعد الربط)
 * ودالة تحدّث الحملة في البيانات المحمّلة بلا إعادة جلب من Meta.
 */
const CampaignLinkContext = createContext<{
  period: InsightsPeriod;
  onLinked: (campaignId: string, patch: Pick<CampaignRow, "productName" | "productAuto" | "realOrders">) => void;
} | null>(null);

// قائمة المنتجات تُجلب مرة واحدة عند أول فتح لمنتقي الربط وتُشارك بين البطاقات.
let linkableProducts: Promise<{ id: string; name: string }[]> | null = null;
function loadLinkableProducts() {
  linkableProducts ??= getLinkableProducts().catch((e) => {
    linkableProducts = null;
    throw e;
  });
  return linkableProducts;
}

export default function InsightsPanel({
  onHealth,
}: {
  onHealth?: (h: InsightsHealth) => void;
}) {
  const [preset, setPreset] = useState("last_30d");
  const [healthFilter, setHealthFilter] = useState<HealthFilter>("all");
  const [custom, setCustom] = useState(false);
  const [since, setSince] = useState("");
  const [until, setUntil] = useState("");
  const [activeOnly, setActiveOnly] = useState(false);
  const [showIdle, setShowIdle] = useState(false);
  const [data, setData] = useState<AdInsightsResult | null>(null);
  const [loadedPeriod, setLoadedPeriod] = useState<InsightsPeriod>({ datePreset: "last_30d" });
  const onLinked = useCallback(
    (campaignId: string, patch: Pick<CampaignRow, "productName" | "productAuto" | "realOrders">) =>
      setData((prev) =>
        prev && {
          ...prev,
          accounts: prev.accounts.map((acc) => ({
            ...acc,
            campaigns: acc.campaigns.map((c) => (c.id === campaignId ? { ...c, ...patch } : c)),
          })),
        },
      ),
    [],
  );
  const linkCtx = useMemo(() => ({ period: loadedPeriod, onLinked }), [loadedPeriod, onLinked]);
  const [pending, startTransition] = useTransition();

  const load = useCallback(() => {
    startTransition(async () => {
      const usingCustom = custom && !!since && !!until;
      const period: InsightsPeriod = {
        datePreset: usingCustom ? undefined : preset,
        since: usingCustom ? since : undefined,
        until: usingCustom ? until : undefined,
      };
      const r = await getAdInsights({ ...period, activeOnly });
      setData(r);
      setLoadedPeriod(period);
    });
  }, [custom, since, until, preset, activeOnly]);

  // تحميل عند فتح التبويب وعند تغيّر (الفترة/النطاق/النوع). النطاق المخصّص يُحمَّل
  // فقط عند اكتمال الطرفين.
  useEffect(() => {
    if (custom && (!since || !until)) return;
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preset, custom, since, until, activeOnly]);

  // تحديث حالة إعلان محلياً بعد تشغيله/إطفائه (بلا إعادة جلب الكل).
/** تحديث حالة حملة محلياً بعد تشغيلها/إطفائها (بلا إعادة جلب الكل). */
const setCampaignStatus = useCallback(
  (accId: string, campId: string, status: string) => {
    setData((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        accounts: prev.accounts.map((a) => {
          if (a.id !== accId) return a;
          const campaigns = a.campaigns.map((c) =>
            c.id === campId ? { ...c, status } : c,
          );
          const ads = campaigns.flatMap((c) => c.ads);
          return {
            ...a,
            campaigns,
            ads,
            activeCount: ads.filter((ad) => ad.status === "ACTIVE").length,
          };
        }),
      };
    });
  },
  [],
);

  const setAdStatus = useCallback(
    (accId: string, adId: string, status: string) => {
      setData((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          accounts: prev.accounts.map((a) => {
            if (a.id !== accId) return a;
            const ads = a.ads.map((ad) =>
              ad.id === adId ? { ...ad, status } : ad,
            );
            return {
              ...a,
              ads,
              activeCount: ads.filter((ad) => ad.status === "ACTIVE").length,
            };
          }),
        };
      });
    },
    [],
  );

/** عدّادات الفئات تُحتسب من الحملات (كل إعلاناتها) — المصدر الوحيد للحقيقة. */
function countAllAds(a: AccountInsight): AdInsightRow[] {
  return a.campaigns.length > 0
    ? a.campaigns.flatMap((c) => c.ads)
    : a.ads;
}

  // الحملات الموقوفة التي لم تصرف شيئاً في الفترة تُخفى افتراضياً: بطاقات صفرية
  // لا تضيف معلومة. تبقى الحملة ظاهرة إن صرفت، أو فيها إعلان نشط أو مرفوض أو
  // يحتاج انتباهاً — كي لا تختفي حملة بدأت للتو أو مشكلة تحتاج حلاً.
  const scoped = useMemo(() => {
    if (!data?.ok) return { accounts: [] as { acc: AccountInsight; campaigns: CampaignRow[]; allAds: AdInsightRow[] }[], hidden: 0 };
    let hidden = 0; // عدد الحملات الخاملة (مخفية أو ظاهرة بطلب المالك)
    const accounts = data.accounts.map((acc) => {
      if (acc.campaigns.length === 0) return { acc, campaigns: acc.campaigns, allAds: acc.ads };
      const live = acc.campaigns.filter((c) => !isIdleCampaign(c));
      hidden += acc.campaigns.length - live.length;
      const campaigns = showIdle ? acc.campaigns : live;
      return { acc, campaigns, allAds: campaigns.flatMap((c) => c.ads) };
    });
    return { accounts, hidden };
  }, [data, showIdle]);

  // تصفية الحسابات حسب تصنيف الحالة المختار (مع إبقاء الحساب الذي أرجع خطأً ظاهراً).
  const visibleAccounts = useMemo(() => {
    return scoped.accounts
      .map(({ acc, campaigns: kept, allAds }) => {
        const campaigns =
          healthFilter === "all"
            ? kept
            : kept
                .map((c) => ({
                  ...c,
                  ads: c.ads.filter(
                    (ad) => bucketOf(ad.status) === healthFilter,
                  ),
                  adSets: c.adSets
                    .map((s) => ({
                      ...s,
                      ads: s.ads.filter(
                        (ad) => bucketOf(ad.status) === healthFilter,
                      ),
                    }))
                    .filter((s) => s.ads.length > 0),
                }))
                .filter((c) => c.ads.length > 0);
        return {
          acc,
          allAds,
          campaigns,
          ads:
            healthFilter === "all"
              ? allAds
              : allAds.filter((ad) => bucketOf(ad.status) === healthFilter),
        };
      })
      .filter((x) => !!x.acc.error || x.ads.length > 0);
  }, [scoped, healthFilter]);

  // عدّادات الشرائح من البيانات الحالية.
  const bucketCounts = useMemo(() => {
    const c: Record<HealthFilter, number> = {
      all: 0,
      active: 0,
      attention: 0,
      rejected: 0,
      paused: 0,
    };
    for (const a of scoped.accounts)
      for (const ad of a.allAds) {
        c[bucketOf(ad.status)] += 1;
        c.all += 1;
      }
    return c;
  }, [scoped]);

  // نبضة عامة تُعرض كنقطة على تبويب «الأداء» أينما كان المالك في الصفحة.
  const health: InsightsHealth = useMemo(() => {
    if (!data) return null;
    if (!data.ok) return "problem";
    const ads = data.accounts.flatMap((a) => countAllAds(a));
    if (
      ads.some(
        (ad) =>
          bucketOf(ad.status) === "rejected" ||
          bucketOf(ad.status) === "attention",
      )
    )
      return "problem";
    if (ads.some((ad) => ad.status === "ACTIVE")) return "running";
    return "idle";
  }, [data]);

  useEffect(() => {
    onHealth?.(health);
  }, [health, onHealth]);

  const totals = data?.totals;
  // كلفة الشراء/الرسالة المجمّعة: متوسط كلفة كل حساب موزوناً بعدد نتائجه
  // (لا نقسم الصرف الكلي لأنه يشمل حملات الرسائل والشراء معاً).
  const blendedCost = useMemo(() => {
    const blend = (pick: (a: AccountInsight) => { count: number; cost: number | null }) => {
      let paid = 0;
      let count = 0;
      for (const a of data?.accounts ?? []) {
        const m = pick(a);
        if (m.cost != null && m.count > 0) {
          paid += m.cost * m.count;
          count += m.count;
        }
      }
      return count > 0 ? paid / count : null;
    };
    return { purchase: blend((a) => a.purchase), message: blend((a) => a.message) };
  }, [data]);
  const liveAccounts = (data?.accounts ?? []).filter((a) => a.activeCount > 0).length;

  return (
    <CampaignLinkContext.Provider value={linkCtx}>
    <div className="space-y-5">
      {/* ── شريط الفلاتر: الفترة ثم الحالة ── */}
      <div className="mk-edge-xl border bg-card">
        <div className="h-1 bg-primary/70" style={STRIPE_EDGE} />
        <div className="p-4 space-y-4">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <p className="text-xs font-medium text-muted-foreground flex items-center gap-1.5">
              <CalendarRange className="w-3.5 h-3.5" /> الفترة
            </p>
            {pending && (
              <span className="text-xs text-muted-foreground flex items-center gap-1">
                <Loader2 className="w-3.5 h-3.5 animate-spin" /> جارٍ الجلب…
              </span>
            )}
          </div>
          {/* أزرار الفترة كمفتاح مقسّم */}
          <div className="flex flex-wrap gap-1 rounded-lg bg-muted/60 p-1">
            {DATE_PRESETS.map((p) => (
              <PeriodButton
                key={p.key}
                on={!custom && preset === p.key}
                onClick={() => {
                  setCustom(false);
                  setPreset(p.key);
                }}
              >
                {p.label}
              </PeriodButton>
            ))}
            <PeriodButton on={custom} onClick={() => setCustom(true)}>
              نطاق مخصّص
            </PeriodButton>
          </div>
          {custom && (
            <div className="flex items-end gap-2 flex-wrap rounded-lg border border-dashed p-3">
              <div>
                <label className="text-[11px] text-muted-foreground">من</label>
                <Input
                  type="date"
                  value={since}
                  onChange={(e) => setSince(e.target.value)}
                  className="mt-1 h-8 w-40"
                />
              </div>
              <div>
                <label className="text-[11px] text-muted-foreground">إلى</label>
                <Input
                  type="date"
                  value={until}
                  onChange={(e) => setUntil(e.target.value)}
                  className="mt-1 h-8 w-40"
                />
              </div>
              {(!since || !until) && (
                <span className="text-xs text-muted-foreground pb-2">
                  اختر الطرفين لعرض النتائج
                </span>
              )}
            </div>
          )}

          {/* تصفية سريعة بحالة الإعلان — خانات بأعدادها الحية */}
          {data?.ok && bucketCounts.all > 0 && (
            <div className="border-t pt-4 space-y-2">
              <p className="text-xs font-medium text-muted-foreground flex items-center gap-1.5">
                <Filter className="w-3.5 h-3.5" /> حالة الإعلانات
              </p>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
                <HealthChip
                  label="الكل"
                  count={bucketCounts.all}
                  dot="bg-primary"
                  onCls="border-primary/60 bg-primary/5 ring-1 ring-primary/30"
                  on={healthFilter === "all" && !activeOnly}
                  onClick={() => {
                    setHealthFilter("all");
                    if (activeOnly) setActiveOnly(false); // إلغاء جلب «النشطة فقط» من Meta
                  }}
                />
                {HEALTH_BUCKETS.map((b) => {
                  const isLive = b.key === "active";
                  return (
                    <HealthChip
                      key={b.key}
                      label={b.label}
                      count={bucketCounts[b.key]}
                      dot={b.dot}
                      onCls={b.on}
                      on={isLive ? activeOnly : healthFilter === b.key}
                      onClick={() => {
                        if (isLive) {
                          // توحيد: «نشطة الآن» هنا = الجلب الحي للنشطة من Meta +
                          // التصفية المحلية معاً (بدل الزر المكرر الذي كان أعلاه).
                          const next = !activeOnly;
                          setActiveOnly(next);
                          setHealthFilter(next ? "active" : "all");
                        } else {
                          setHealthFilter(b.key);
                        }
                      }}
                    />
                  );
                })}
              </div>
              {scoped.hidden > 0 && (
                <p className="text-[11px] text-muted-foreground flex items-center gap-1.5 flex-wrap">
                  <span>
                    {showIdle
                      ? `تظهر ${num(scoped.hidden)} حملة موقوفة بلا صرف في هذه الفترة.`
                      : `أُخفيت ${num(scoped.hidden)} حملة موقوفة بلا صرف في هذه الفترة.`}
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowIdle((v) => !v)}
                    className="underline font-medium text-foreground/80 hover:text-foreground"
                  >
                    {showIdle ? "إخفاؤها" : "إظهارها"}
                  </button>
                </p>
              )}
            </div>
          )}
        </div>
      </div>

      {/* أول تحميل: هيكل البطاقات بدل صفحة فارغة */}
      {!data && pending && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3" aria-hidden>
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="mk-edge-xl border bg-card">
              <div className="h-1 bg-muted" style={STRIPE_EDGE} />
              <div className="p-3.5 space-y-2 animate-pulse">
                <div className="h-3 w-20 rounded bg-muted" />
                <div className="h-6 w-24 rounded bg-muted" />
                <div className="h-2.5 w-16 rounded bg-muted" />
              </div>
            </div>
          ))}
        </div>
      )}

      {/* ── الإجمالي ── */}
      {data?.ok && totals && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <StatCard
            Icon={Wallet}
            stripe="bg-sky-500"
            label="إجمالي الصرف"
            value={money(totals.spend, totals.currency)}
            sub={`عبر ${num(totals.accountsShown)} ${totals.accountsShown === 1 ? "حساب" : "حسابات"}`}
          />
          <StatCard
            Icon={ShoppingBag}
            stripe="bg-green-500"
            label="شراء Meta"
            value={num(totals.purchases)}
            sub={blendedCost.purchase != null ? `الكلفة ${cost(blendedCost.purchase, totals.currency)}` : "لا عمليات شراء"}
            ok={totals.purchases > 0}
          />
          <StatCard
            Icon={MessageCircle}
            stripe="bg-purple-500"
            label="محادثات Meta"
            value={num(totals.messages)}
            sub={blendedCost.message != null ? `الكلفة ${cost(blendedCost.message, totals.currency)}` : "لا محادثات"}
            ok={totals.messages > 0}
          />
          <StatCard
            Icon={BarChart3}
            stripe={liveAccounts > 0 ? "bg-green-500" : "bg-muted-foreground/25"}
            label="حسابات ظاهرة"
            value={`${num(totals.accountsShown)} / ${num(totals.accountsTotal)}`}
            sub={liveAccounts > 0 ? `${num(liveAccounts)} فيها إعلانات نشطة` : "لا إعلانات نشطة"}
          />
        </div>
      )}

      {/* ── الحالات ── */}
      {data && !data.ok && (
        <div className="mk-edge-xl border border-red-300 dark:border-red-900 bg-card">
          <div className="h-1 bg-red-500" style={STRIPE_EDGE} />
          <div className="p-4 text-sm text-red-700 dark:text-red-400 flex items-center gap-2.5">
            <span className="w-8 h-8 rounded-full bg-red-50 dark:bg-red-950/40 flex items-center justify-center shrink-0">
              <AlertTriangle className="w-4 h-4" />
            </span>
            {data.message}
          </div>
        </div>
      )}
      {data?.ok && data.accounts.length === 0 && (
        <div className="rounded-xl border border-dashed bg-card px-6 py-10 text-center space-y-2">
          <span className="w-12 h-12 mx-auto rounded-full bg-muted flex items-center justify-center">
            <BarChart3 className="w-6 h-6 text-muted-foreground" />
          </span>
          <p className="font-semibold">
            {activeOnly
              ? "لا توجد حسابات فيها إعلانات نشطة حالياً"
              : "لا توجد بيانات في هذه الفترة"}
          </p>
          <p className="text-sm text-muted-foreground">
            جرّب فترة أوسع أو بدّل إلى «كل الإعلانات».
          </p>
        </div>
      )}

      {/* ── الحسابات — حسابان في الصف، وثلاثة على الشاشات الأوسع (بطاقات متساوية
          الارتفاع داخل الصف) ── */}
      {data?.ok && visibleAccounts.length === 0 && bucketCounts.all > 0 && (
        <div className="rounded-xl border border-dashed bg-card px-6 py-10 text-center space-y-2">
          <span className="w-12 h-12 mx-auto rounded-full bg-muted flex items-center justify-center">
            <BarChart3 className="w-6 h-6 text-muted-foreground" />
          </span>
          <p className="font-semibold">لا إعلانات في هذا التصنيف</p>
          <p className="text-sm text-muted-foreground">
            جرّب تصنيفاً آخر أو وسّع الفترة الزمنية.
          </p>
        </div>
      )}
      {data?.ok && visibleAccounts.length > 0 && (
        <div className="grid grid-cols-1 lg:grid-cols-2 2xl:grid-cols-3 gap-4 items-stretch">
          {visibleAccounts.map(({ acc, campaigns }) => (
            <AccountCard
              key={acc.id}
              acc={acc}
              campaigns={campaigns}
              activeOnly={activeOnly}
              filtered={healthFilter !== "all"}
              onAdStatus={(adId, status) => setAdStatus(acc.id, adId, status)}
              onCampaignStatus={(campId, status) =>
                setCampaignStatus(acc.id, campId, status)
              }
            />
          ))}
        </div>
      )}
    </div>
    </CampaignLinkContext.Provider>
  );
}

/** تنبيه «بلا منتج» مع منتقي ربط داخل البطاقة نفسها. */
function LinkProductInline({ campaignId, campaignName }: { campaignId: string; campaignName: string }) {
  const ctx = useContext(CampaignLinkContext);
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [products, setProducts] = useState<{ id: string; name: string }[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [productId, setProductId] = useState("");
  const [pending, startTransition] = useTransition();

  const openPicker = () => {
    setOpen(true);
    if (products) return;
    setLoadError(false);
    loadLinkableProducts()
      .then(setProducts)
      .catch(() => setLoadError(true));
  };

  const link = () =>
    startTransition(async () => {
      if (!ctx || !productId) return;
      const r = await linkCampaignToProduct({ campaignId, campaignName, productId, period: ctx.period });
      toast({ description: r.message, variant: r.success ? undefined : "destructive", duration: 6000 });
      if (r.success)
        ctx.onLinked(campaignId, { productName: r.productName, productAuto: false, realOrders: r.realOrders });
    });

  return (
    <div className="text-[11px] rounded-md border border-amber-300 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/30 text-amber-700 dark:text-amber-500 px-2 py-1.5 space-y-2">
      <div className="flex items-center gap-1">
        <AlertTriangle className="w-3 h-3 shrink-0" />
        <span className="flex-1">بلا منتج — صرفها لا يُحتسب في الأرباح</span>
        {!open && (
          <button
            type="button"
            onClick={openPicker}
            className="underline font-medium shrink-0 hover:text-amber-900 dark:hover:text-amber-300"
          >
            اربطها
          </button>
        )}
      </div>
      {open && (
        <div className="space-y-1.5">
          {loadError ? (
            <p className="text-red-600 dark:text-red-400">
              تعذّر جلب المنتجات.{" "}
              <button type="button" className="underline" onClick={openPicker}>
                إعادة المحاولة
              </button>
            </p>
          ) : (
            <AppSelect
              size="sm"
              aria-label="المنتج"
              value={productId}
              onValueChange={setProductId}
              disabled={!products || pending}
              placeholder={products ? "اختر المنتج…" : "جارٍ تحميل المنتجات…"}
              searchable
              searchPlaceholder="ابحث باسم المنتج"
              options={(products ?? []).map((p) => ({ value: p.id, label: p.name }))}
              className="bg-background text-foreground"
            />
          )}
          <div className="flex gap-1.5">
            <button
              type="button"
              onClick={link}
              disabled={!productId || pending}
              className="flex-1 h-7 rounded-md bg-amber-600 text-white font-medium flex items-center justify-center gap-1 hover:bg-amber-700 disabled:opacity-50"
            >
              {pending ? <Loader2 className="w-3 h-3 animate-spin" /> : <Package className="w-3 h-3" />}
              ربط بالمنتج
            </button>
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                setProductId("");
              }}
              disabled={pending}
              className="h-7 px-2.5 rounded-md border border-amber-300 dark:border-amber-900 hover:bg-amber-100 dark:hover:bg-amber-950/50"
            >
              إلغاء
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/** بطاقة ملخص أعلى الصفحة — بنفس لغة بطاقات الحسابات والحملات. */
function StatCard({
  Icon,
  stripe,
  label,
  value,
  sub,
  ok,
}: {
  Icon: React.ComponentType<{ className?: string }>;
  stripe: string;
  label: string;
  value: string;
  sub?: string;
  ok?: boolean;
}) {
  return (
    <div className="mk-edge-xl border bg-card flex flex-col">
      <div className={`h-1 shrink-0 ${stripe}`} style={STRIPE_EDGE} />
      <div className="p-3.5 space-y-1.5">
        <p className="text-xs text-muted-foreground flex items-center gap-1.5 leading-none">
          <Icon className="w-3.5 h-3.5 shrink-0" />
          {label}
        </p>
        <p className="text-2xl font-bold tabular-nums leading-tight truncate">
          <span dir="ltr">{value}</span>
        </p>
        {sub && (
          <p className={`text-[11px] leading-none ${ok ? "text-green-600 dark:text-green-400" : "text-muted-foreground"}`}>
            {sub}
          </p>
        )}
      </div>
    </div>
  );
}

/** خانة تصفية بحالة الإعلان — شريط ملوّن وعدد كبير، كبطاقات الملخص. */
function HealthChip({
  label,
  count,
  dot,
  onCls,
  on,
  onClick,
}: {
  label: string;
  count: number;
  dot: string;
  onCls: string;
  on: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={on}
      className={`mk-edge-lg border text-start transition-all ${
        on ? onCls : "bg-card hover:bg-muted/50 hover:border-foreground/20"
      } ${count === 0 && !on ? "opacity-60" : ""}`}
    >
      <div className={`h-0.5 ${dot}`} style={STRIPE_EDGE} />
      <div className="px-3 py-2 flex items-center justify-between gap-2">
        <span className="text-xs font-medium flex items-center gap-1.5 min-w-0">
          <span className={`w-2 h-2 rounded-full shrink-0 ${dot}`} />
          <span className="truncate">{label}</span>
        </span>
        <span className="text-lg font-bold tabular-nums leading-none">{num(count)}</span>
      </div>
    </button>
  );
}

/** زر فترة داخل المفتاح المقسّم — المختار يبرز كبطاقة فوق الخلفية. */
function PeriodButton({
  on,
  onClick,
  children,
}: {
  on: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={on}
      className={`h-8 px-3 rounded-md text-xs font-medium transition-all ${
        on
          ? "bg-background text-foreground shadow-sm ring-1 ring-border"
          : "text-muted-foreground hover:text-foreground hover:bg-background/60"
      }`}
    >
      {children}
    </button>
  );
}

function AccountCard({
  acc,
  campaigns,
  activeOnly,
  filtered,
  onAdStatus,
  onCampaignStatus,
}: {
  acc: AccountInsight;
  campaigns: CampaignRow[];
  activeOnly: boolean;
  filtered: boolean;
  onAdStatus: (adId: string, status: string) => void;
  onCampaignStatus: (campId: string, status: string) => void;
}) {
  const [open, setOpen] = useState(false);
  // الحساب الآن نصف/ثلث عرض الصفحة — نعرض أهم 4 حملات (صفّان × عمودين) والبقية بزر.
  const shown = open ? campaigns : campaigns.slice(0, 4);
  const hasMore = campaigns.length > 4;

  return (
    <div className="mk-edge-2xl border bg-card flex flex-col h-full">
      {/* شريط علوي: أخضر = فيه إعلانات نشطة، أحمر = خطأ في جلب الحساب */}
      <div
        className={`h-1 shrink-0 ${
          acc.error ? "bg-red-500" : acc.activeCount > 0 ? "bg-green-500" : "bg-muted-foreground/25"
        }`}
       style={STRIPE_EDGE}
      />
      <div className="p-4 sm:p-5 flex flex-col gap-4 flex-1">
      {/* رأس الحساب: الاسم والرقم مقابل صرف الفترة */}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 space-y-1.5">
          <div className="flex items-center gap-2 flex-wrap">
            <h3 className="font-bold text-lg leading-tight truncate">{acc.name}</h3>
            {acc.activeCount > 0 ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-green-300 dark:border-green-900 bg-green-50 dark:bg-green-950/30 text-green-700 dark:text-green-400 px-2 py-0.5 text-[11px] leading-none">
                <Radio className="w-3 h-3" /> {num(acc.activeCount)} نشط
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 rounded-full border bg-muted text-muted-foreground px-2 py-0.5 text-[11px] leading-none">
                <span className="w-1.5 h-1.5 rounded-full bg-muted-foreground/50" /> لا إعلانات نشطة
              </span>
            )}
          </div>
          <p className="text-[11px] text-muted-foreground tabular-nums" dir="ltr">
            {acc.accountId}
          </p>
        </div>
        <div className="shrink-0 text-end">
          <p className="text-[11px] text-muted-foreground flex items-center justify-end gap-1">
            <Wallet className="w-3 h-3" /> صرف الفترة
          </p>
          <p className="text-2xl font-bold leading-tight tabular-nums mt-1" dir="ltr">
            {money(acc.spend, acc.currency)}
          </p>
        </div>
      </div>
      {acc.error && (
        <p className="text-xs rounded-lg border border-red-300 dark:border-red-900 bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-400 px-2.5 py-1.5 flex items-start gap-1.5">
          <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" /> {acc.error}
        </p>
      )}

      {/* نتائج Meta للحساب — بنفس خانات بطاقة الحملة */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
        <ResultTile
          Icon={ShoppingBag}
          label="شراء Meta"
          value={num(acc.purchase.count)}
          sub={cost(acc.purchase.cost, acc.currency)}
          ok={acc.purchase.count > 0}
        />
        <ResultTile
          Icon={MessageCircle}
          label="محادثات Meta"
          value={num(acc.message.count)}
          sub={cost(acc.message.cost, acc.currency)}
          ok={acc.message.count > 0}
        />
        <ResultTile label="ظهور" value={num(acc.impressions)} />
        <ResultTile label="وصول" value={num(acc.reach)} />
      </div>

      {/* بطاقات الحملات — الوحدة التي يديرها المالك؛ كل بطاقة توسّع لعرض
          المجموعات الإعلانية وإعلاناتها عند توفر أكثر من واحدة */}
      {campaigns.length > 0 ? (
        <div className="space-y-3 flex-1">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {shown.map((camp) => (
              <CampaignCard
                key={camp.id}
                camp={camp}
                currency={acc.currency}
                accountId={acc.accountId}
                onCampaignStatus={(status) =>
                  onCampaignStatus(camp.id, status)
                }
                onAdStatus={onAdStatus}
              />
            ))}
          </div>
          {hasMore && (
            <button
              type="button"
              onClick={() => setOpen((v) => !v)}
              className="w-full py-2 text-xs text-primary hover:bg-muted rounded-lg border border-dashed flex items-center justify-center gap-1"
            >
              {open ? (
                <>
                  <ChevronUp className="w-3.5 h-3.5" /> إخفاء
                </>
              ) : (
                <>
                  <ChevronDown className="w-3.5 h-3.5" /> عرض كل الحملات (
                  {campaigns.length})
                </>
              )}
            </button>
          )}
        </div>
      ) : (
        <div className="flex-1 flex items-center justify-center rounded-lg border border-dashed py-6 text-xs text-muted-foreground text-center">
          {filtered
            ? "لا حملات بهذه الحالة في هذا الحساب."
            : activeOnly
              ? "لا إعلانات نشطة في هذا الحساب ضمن الفترة."
              : "لا إعلانات بصرف في هذه الفترة."}
        </div>
      )}
      </div>
    </div>
  );
}

/** خانة نتيجة في رأس الحساب — رقم كبير وتحته الكلفة (خضراء عند وجود نتائج). */
function ResultTile({
  Icon,
  label,
  value,
  sub,
  ok,
}: {
  Icon?: React.ComponentType<{ className?: string }>;
  label: string;
  value: string;
  sub?: string;
  ok?: boolean;
}) {
  return (
    <div className="rounded-lg bg-muted/50 p-2.5 space-y-1 min-w-0">
      <p className="text-[11px] text-muted-foreground flex items-center gap-1 leading-none whitespace-nowrap">
        {Icon && <Icon className="w-3 h-3 shrink-0" />}
        {label}
      </p>
      <p className="text-xl font-bold tabular-nums leading-tight truncate">{value}</p>
      {sub !== undefined && (
        <p className={`text-[10px] leading-none ${ok ? "text-green-600 dark:text-green-400" : "text-muted-foreground"}`}>
          الكلفة <span dir="ltr" className="font-semibold">{sub}</span>
        </p>
      )}
    </div>
  );
}

/** اسم إعلان أنظف — نحذف لواحق النظام «— التاريخ — إعلان» (لا تمسّ أسماء أخرى). */
function prettyAdName(name: string) {
  const cleaned = name
    .replace(/\s*—\s*إعلان\s*$/, "")
    .replace(/\s*—\s*\d{4}-\d{2}-\d{2}\s*$/, "")
    .trim();
  return cleaned || name;
}

/** تسمية عربية لهدف الحملة. */
function objectiveLabel(obj: string | null) {
  const o = obj || "";
  if (o.includes("SALES") || o.includes("CONVERSION")) return "مبيعات";
  if (o.includes("ENGAGEMENT") || o.includes("MESSAGE")) return "تفاعل";
  if (o.includes("TRAFFIC")) return "زيارات";
  if (o.includes("LEADS")) return "عملاء محتملون";
  if (o.includes("AWARENESS")) return "وعي";
  if (o.includes("APP")) return "تطبيق";
  return null;
}

function StatusBadge({ status }: { status: string }) {
  const active = status === "ACTIVE";
  const issue = [
    "WITH_ISSUES",
    "DISAPPROVED",
    "PENDING_REVIEW",
    "IN_PROCESS",
  ].includes(status);
  const cls = active
    ? "border-green-300 dark:border-green-900 bg-green-50 dark:bg-green-950/30 text-green-700 dark:text-green-400"
    : issue
      ? "border-amber-300 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/30 text-amber-700 dark:text-amber-500"
      : "border-border bg-muted text-muted-foreground";
  const dot = active
    ? "bg-green-500"
    : issue
      ? "bg-amber-500"
      : "bg-muted-foreground/50";
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[10px] leading-none shrink-0 ${cls}`}
    >
      <span className={`w-1.5 h-1.5 rounded-full ${dot}`} />
      {STATUS_AR[status] || status}
    </span>
  );
}

/**
 * بطاقة الحملة الإعلانية — الوحدة التي يديرها المالك في مدير إعلانات Meta.
 * حافة ملونة بحالة الحملة، وعند وجود أكثر من مجموعة إعلانية أو أكثر من إعلان
 * يظهر زر توسيع يعرض المجموعات وإعلانات كل مجموعة.
 */
function CampaignCard({
  camp,
  currency,
  accountId,
  onCampaignStatus,
  onAdStatus,
}: {
  camp: CampaignRow;
  currency: string | null;
  /** رقم الحساب الإعلاني (بلا act_) — لبناء رابط مدير الإعلانات. */
  accountId: string;
  onCampaignStatus: (status: string) => void;
  onAdStatus: (adId: string, status: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const { toast } = useToast();
  const running = camp.status === "ACTIVE";
  const bucket = bucketOf(camp.status);
  const topBar =
    bucket === "active"
      ? "bg-green-500"
      : bucket === "attention"
        ? "bg-amber-500"
        : bucket === "rejected"
          ? "bg-red-500"
          : "bg-muted-foreground/25";
  const verdict = verdictFor(camp.status);
  // حكم الحالة يُعرض فقط عند وجود ما يستدعي الانتباه — النشطة والموقوفة تكفيها الشارة.
  const showVerdict = bucket === "attention" || bucket === "rejected";
  const achieved = camp.purchase.count > 0 || camp.message.count > 0;
  const spendingNoResults = camp.spend > 0 && !achieved;
  const primary =
    camp.purchase.count > 0 || (camp.purchase.cost != null && camp.message.cost == null)
      ? { label: "شراء Meta", m: camp.purchase, Icon: ShoppingBag }
      : { label: "محادثات Meta", m: camp.message, Icon: MessageCircle };
  const objLabel = objectiveLabel(camp.objective);
  const realTotal = camp.realOrders
    ? REAL_ORDER_STATUSES.reduce((sum, key) => sum + camp.realOrders![key], 0)
    : null;
  // توسيع تلقائي إذا الحملة فيها أكثر من مجموعة إعلانية أو أكثر من إعلان.
  const hasChildren = camp.adSets.length > 1 || camp.ads.length > 1;
  const childCount =
    camp.adSets.length > 0
      ? camp.adSets.length
      : camp.ads.length;

  const toggle = () =>
    startTransition(async () => {
      const r = await setCampaignActive(camp.id, !running);
      toast({
        description: r.message,
        variant: r.success ? undefined : "destructive",
        duration: r.success ? 6000 : 5000,
      });
      if (r.success && r.status)
        onCampaignStatus(r.status === "ACTIVE" ? "ACTIVE" : "CAMPAIGN_PAUSED");
    });

  return (
    <div className="mk-edge-xl border bg-card flex flex-col hover:border-primary/40 hover:shadow-md transition-all">
      {/* شريط علوي بلون حالة الحملة */}
      <div className={`h-1 shrink-0 ${topBar}`} style={STRIPE_EDGE} />
      <div className="p-4 flex flex-col gap-3 flex-1">
        {/* الحالة + الهدف */}
        <div className="flex items-center justify-between gap-2">
          <StatusBadge status={camp.status} />
          {objLabel && (
            <span className="text-[10px] text-muted-foreground rounded-full bg-muted px-2 py-0.5 leading-none shrink-0">
              {objLabel}
            </span>
          )}
        </div>

        {/* اسم الحملة (يفتحها في مدير إعلانات Meta) + المنتج المرتبط */}
        <div className="space-y-1">
          <a
            href={`https://adsmanager.facebook.com/adsmanager/manage/campaigns?act=${accountId}&selected_campaign_ids=${camp.id}`}
            target="_blank"
            rel="noopener noreferrer"
            className="group inline-flex items-start gap-1 font-bold text-[15px] leading-snug hover:text-primary"
            title={`${camp.name} — فتح في مدير الإعلانات`}
          >
            <span className="line-clamp-2">{camp.name}</span>
            <ExternalLink className="w-3 h-3 mt-1 shrink-0 opacity-0 group-hover:opacity-60 transition-opacity" />
          </a>
          {camp.productName ? (
            <p className="text-[11px] text-muted-foreground flex items-start gap-1">
              <Package className="w-3 h-3 mt-0.5 shrink-0" />
              <span className="line-clamp-1" title={camp.productName}>{camp.productName}</span>
              {camp.productAuto && <span className="opacity-60 shrink-0">(تلقائي)</span>}
            </p>
          ) : (
            // بلا منتج = صرف هذه الحملة لا يُنسب لأي منتج في الأرباح — يُربط من هنا
            // مباشرة (نفس ربط صفحة المصاريف، وينقل صرفها المحفوظ للمنتج).
            <LinkProductInline campaignId={camp.id} campaignName={camp.name} />
          )}
          {showVerdict && (
            <p className={`text-[11px] font-medium flex items-center gap-1 ${verdict.cls}`}>
              <verdict.Icon className="w-3 h-3 shrink-0" />
              {verdict.text}
            </p>
          )}
        </div>

        {/* المقارنة الأساسية: نتيجة Meta مقابل الطلبات الفعلية في المتجر */}
        <div className="grid grid-cols-2 gap-2">
          <div className="rounded-lg bg-muted/50 p-2.5 space-y-1">
            <p className="text-[11px] text-muted-foreground flex items-center gap-1 leading-none whitespace-nowrap">
              <primary.Icon className="w-3 h-3 shrink-0" />
              {primary.label}
            </p>
            <p className="text-xl font-bold tabular-nums leading-tight">{num(primary.m.count)}</p>
            <p
              className={`text-[10px] leading-none ${
                achieved
                  ? "text-green-600 dark:text-green-400"
                  : spendingNoResults
                    ? "text-amber-600 dark:text-amber-500"
                    : "text-muted-foreground"
              }`}
            >
              الكلفة <span dir="ltr" className="font-semibold">{cost(primary.m.cost, currency)}</span>
            </p>
          </div>
          <div className="rounded-lg bg-muted/50 p-2.5 space-y-1" title="طلبات المنتج (الرئيسية، م: معلق، م: مكتمل، م: راجع، م: استلام مرتجع) التي وصلت أثناء تشغيل الحملة فعلاً — الساعات التي صرفت فيها داخل الفترة المختارة، بتوقيت بغداد.">
            <p className="text-[11px] text-muted-foreground flex items-center gap-1 leading-none whitespace-nowrap">
              <ShoppingCart className="w-3 h-3 shrink-0" />
              طلبات فعلية
            </p>
            <p className="text-xl font-bold tabular-nums leading-tight">{realTotal == null ? "—" : num(realTotal)}</p>
            <p className="text-[10px] text-muted-foreground leading-none">
              {realTotal != null ? "أثناء تشغيل الحملة" : camp.productName ? "تعذّر العدّ" : "اربط منتجاً لعدّها"}
            </p>
          </div>
        </div>

        {/* توزيع الطلبات الفعلية على الحالات */}
        {camp.realOrders && <RealOrdersBreakdown orders={camp.realOrders} total={realTotal ?? 0} />}

        {/* مطابقة طلبات المنتج: هذه الحملة + حملات أخرى + خارج الحملات */}
        {camp.orderRecon && realTotal != null && camp.orderRecon.total > 0 && (
          <OrderRecon recon={camp.orderRecon} mine={realTotal} />
        )}

        {/* الصرف والميزانية والظهور */}
        <div className="grid grid-cols-3 divide-x divide-x-reverse rounded-lg border text-center">
          <Metric
            label={camp.budget?.period === "lifetime" ? "ميزانية كلية" : "ميزانية يومية"}
            value={camp.budget ? money(camp.budget.amount, currency) : "—"}
          />
          <Metric label="الصرف" value={money(camp.spend, currency)} />
          <Metric label="ظهور" value={num(camp.impressions)} />
        </div>

        {/* أزرار الإدارة */}
        <div className="flex gap-2 mt-auto">
          <button
            type="button"
            onClick={toggle}
            disabled={pending}
            className={`flex-1 h-9 rounded-lg border text-sm font-medium flex items-center justify-center gap-1.5 transition-colors disabled:opacity-60 ${
              running
                ? "border-red-300 dark:border-red-900 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30"
                : "border-green-300 dark:border-green-900 text-green-700 dark:text-green-400 hover:bg-green-50 dark:hover:bg-green-950/30"
            }`}
          >
            {pending ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : running ? (
              <>
                <Pause className="w-4 h-4" /> إيقاف الحملة
              </>
            ) : (
              <>
                <Play className="w-4 h-4" /> تشغيل الحملة
              </>
            )}
          </button>
          {hasChildren && (
            <button
              type="button"
              onClick={() => setOpen((v) => !v)}
              className="h-9 px-3 rounded-lg border text-xs text-muted-foreground hover:bg-muted flex items-center gap-1"
              title="المجموعات الإعلانية والإعلانات داخل هذه الحملة"
            >
              {open ? (
                <ChevronUp className="w-3.5 h-3.5" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" />
              )}
              {childCount}
            </button>
          )}
        </div>
      {/* التوسيع: المجموعات الإعلانية وإعلاناتها */}
      {open && hasChildren && (
        <div className="border-t pt-3 space-y-2">
          <p className="text-[11px] font-medium text-muted-foreground flex items-center gap-1">
            <Layers className="w-3 h-3 shrink-0" />
            {camp.adSets.length > 1 ? `المجموعات الإعلانية (${num(camp.adSets.length)})` : `الإعلانات (${num(camp.ads.length)})`}
          </p>
          {camp.adSets.length > 1 || camp.adSets.some((s) => s.ads.length > 1) ? (
            camp.adSets.map((s) => (
              <AdSetBlock
                key={s.id}
                set={s}
                currency={currency}
                onAdStatus={onAdStatus}
              />
            ))
          ) : (
            <div className="grid grid-cols-1 gap-2">
              {camp.ads.map((ad) => (
                <AdMiniCard
                  key={ad.id}
                  ad={ad}
                  currency={currency}
                  onStatus={(status) => onAdStatus(ad.id, status)}
                />
              ))}
            </div>
          )}
        </div>
      )}
      </div>
    </div>
  );
}

/** مجموعة إعلانية داخل الحملة — عنوان صغير وقائمة إعلاناتها. */
function AdSetBlock({
  set,
  currency,
  onAdStatus,
}: {
  set: AdSetRow;
  currency: string | null;
  onAdStatus: (adId: string, status: string) => void;
}) {
  const setBadge = deriveSetBadge(set.status);
  return (
    <div className="rounded-lg bg-muted/40 p-2 space-y-2">
      <div className="flex items-center justify-between gap-2 flex-wrap px-0.5">
        <p className="text-xs font-semibold truncate flex items-center gap-1.5">
          <Layers className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
          {set.name}
        </p>
        <div className="flex items-center gap-1.5 shrink-0">
          {set.budget && (
            <span
              className="text-[10px] text-muted-foreground rounded-full bg-background px-2 py-0.5 leading-none"
              dir="ltr"
            >
              {money(set.budget.amount, currency)}
              {set.budget.period === "lifetime" ? " /إجمالي" : " /يوم"}
            </span>
          )}
          <span
            className={`inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[10px] leading-none ${setBadge.cls}`}
          >
            <span className={`w-1.5 h-1.5 rounded-full ${setBadge.dot}`} />
            {setBadge.label}
          </span>
        </div>
      </div>
      <div className="grid grid-cols-1 gap-2">
        {set.ads.map((ad) => (
          <AdMiniCard
            key={ad.id}
            ad={ad}
            currency={currency}
            onStatus={(status) => onAdStatus(ad.id, status)}
          />
        ))}
        {set.ads.length === 0 && (
          <p className="text-[11px] text-muted-foreground py-1">
            لا إعلانات ضمن هذه المجموعة.
          </p>
        )}
      </div>
    </div>
  );
}

function deriveSetBadge(status: string): {
  label: string;
  cls: string;
  dot: string;
} {
  switch (status) {
    case "ACTIVE":
      return {
        label: "نشطة",
        cls: "border-green-300 dark:border-green-900 bg-green-50 dark:bg-green-950/30 text-green-700 dark:text-green-400",
        dot: "bg-green-500",
      };
    case "ADSET_ATTENTION":
      return {
        label: "بحاجة متابعة",
        cls: "border-amber-300 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/30 text-amber-700 dark:text-amber-500",
        dot: "bg-amber-500",
      };
    case "ADSET_REJECTED":
      return {
        label: "مرفوضة",
        cls: "border-red-300 dark:border-red-900 bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-400",
        dot: "bg-red-500",
      };
    case "ADSET_NO_ACTIVE_ADS":
      return {
        label: "بلا إعلانات",
        cls: "border-border bg-muted text-muted-foreground",
        dot: "bg-muted-foreground/50",
      };
    default:
      return {
        label: "موقوفة",
        cls: "border-border bg-muted text-muted-foreground",
        dot: "bg-muted-foreground/50",
      };
  }
}

/** بطاقة إعلان مختصرة داخل الحملة. */
function AdMiniCard({
  ad,
  currency,
  onStatus,
}: {
  ad: AdInsightRow;
  currency: string | null;
  onStatus: (status: string) => void;
}) {
  const { toast } = useToast();
  const [pending, startTransition] = useTransition();
  const isSales =
    (ad.objective || "").includes("SALES") ||
    (ad.objective || "").includes("CONVERSION");
  const primary = isSales
    ? { label: "شراء Meta", m: ad.purchase }
    : { label: "محادثات Meta", m: ad.message };
  const running = ad.status === "ACTIVE";
  const bucket = bucketOf(ad.status);
  const topBar =
    bucket === "active"
      ? "bg-green-500"
      : bucket === "attention"
        ? "bg-amber-500"
        : bucket === "rejected"
          ? "bg-red-500"
          : "bg-muted-foreground/25";
  const achieved = primary.m.count > 0;
  const spendingNoResults = ad.spend > 0 && !achieved;
  const verdict = verdictFor(ad.status);
  const showVerdict = bucket === "attention" || bucket === "rejected";

  const toggle = () =>
    startTransition(async () => {
      const r = await setAdActive(ad.id, !running);
      toast({
        description: r.message,
        variant: r.success ? undefined : "destructive",
        duration: r.success ? 6000 : 5000,
      });
      if (r.success && r.status) onStatus(r.status);
    });

  return (
    <div className="mk-edge-lg border bg-card flex flex-col">
      {/* شريط علوي بلون حالة الإعلان — كبطاقة الحملة */}
      <div className={`h-0.5 shrink-0 ${topBar}`} style={STRIPE_EDGE} />
      <div className="p-2.5 flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <StatusBadge status={ad.status} />
          <button
            type="button"
            onClick={toggle}
            disabled={pending}
            className={`text-[11px] font-medium rounded-md border px-2 h-6 flex items-center gap-1 transition-colors disabled:opacity-60 ${
              running
                ? "border-red-300 dark:border-red-900 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30"
                : "border-green-300 dark:border-green-900 text-green-700 dark:text-green-400 hover:bg-green-50 dark:hover:bg-green-950/30"
            }`}
          >
            {pending ? (
              <Loader2 className="w-3 h-3 animate-spin" />
            ) : running ? (
              <>
                <Pause className="w-3 h-3" /> إيقاف
              </>
            ) : (
              <>
                <Play className="w-3 h-3" /> تشغيل
              </>
            )}
          </button>
        </div>
        <p className="text-[13px] font-semibold leading-snug line-clamp-2" title={ad.name}>
          {prettyAdName(ad.name)}
        </p>
        {showVerdict && (
          <p className={`text-[11px] font-medium flex items-center gap-1 -mt-1 ${verdict.cls}`}>
            <verdict.Icon className="w-3 h-3 shrink-0" />
            {verdict.text}
          </p>
        )}
        {/* النتيجة وكلفتها والصرف — بنفس شريط مقاييس بطاقة الحملة */}
        <div className="grid grid-cols-3 divide-x divide-x-reverse rounded-lg border text-center">
          <Metric label={primary.label} value={num(primary.m.count)} />
          <Metric
            label="الكلفة"
            value={cost(primary.m.cost, currency)}
            accent={achieved ? "ok" : spendingNoResults ? "warn" : undefined}
          />
          <Metric label="الصرف" value={money(ad.spend, currency)} />
        </div>
      </div>
    </div>
  );
}

const REAL_ORDER_STYLES: Record<keyof RealOrders, { label: string; dot: string; text: string }> = {
  home: { label: "الرئيسية", dot: "bg-sky-500", text: "text-sky-700 dark:text-sky-400" },
  pending: { label: "معلق", dot: "bg-amber-500", text: "text-amber-700 dark:text-amber-500" },
  completed: { label: "مكتمل", dot: "bg-green-500", text: "text-green-700 dark:text-green-400" },
  returned: { label: "راجع", dot: "bg-red-500", text: "text-red-600 dark:text-red-400" },
  returnReceived: { label: "استلام مرتجع", dot: "bg-purple-500", text: "text-purple-700 dark:text-purple-400" },
};

/**
 * سطر المطابقة: طلبات المنتج في الفترة = هذه الحملة + حملات أخرى للمنتج + خارج
 * الحملات — نفس سطر صفحة الأرباح، ليتّضح لماذا لا يساوي عدد البطاقة طلبات المنتج.
 */
function OrderRecon({ recon, mine }: { recon: { total: number; others: number; outside: number }; mine: number }) {
  const parts = [
    { label: "هذه الحملة", value: mine, dot: "bg-sky-500", hint: "وصلت أثناء تشغيل هذه الحملة" },
    { label: "حملات أخرى", value: recon.others, dot: "bg-purple-500", hint: "أثناء حملات أخرى لنفس المنتج فقط" },
    { label: "خارج الحملات", value: recon.outside, dot: "bg-muted-foreground/40", hint: "والحملات كلها مطفأة" },
  ];
  // مطويّ افتراضياً — رقم «طلبات فعلية» أعلاه هو المؤشر؛ المطابقة عند الطلب فقط.
  const [open, setOpen] = useState(false);
  if (!open)
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-expanded={false}
        className="w-full flex items-center justify-between gap-2 rounded-lg border border-dashed px-2.5 h-7 text-[11px] text-muted-foreground hover:text-foreground hover:bg-muted/40 transition-colors"
      >
        <span>
          مطابقة طلبات المنتج في الفترة <span className="font-bold tabular-nums text-foreground">({num(recon.total)})</span>
        </span>
        <ChevronDown className="w-3.5 h-3.5 shrink-0" />
      </button>
    );
  return (
    <div
      className="rounded-lg border bg-muted/30 p-2.5 space-y-2"
      title="كل طلبات المنتج في الفترة مقسّمة: ما وصل أثناء هذه الحملة، وما وصل أثناء حملات أخرى للمنتج فقط، وما وصل والحملات كلها مطفأة."
    >
      <button
        type="button"
        onClick={() => setOpen(false)}
        aria-expanded
        className="w-full flex items-center justify-between gap-2 text-[11px]"
      >
        <span className="text-muted-foreground">طلبات المنتج في الفترة</span>
        <span className="flex items-center gap-1">
          <span className="font-bold tabular-nums text-sm text-foreground">{num(recon.total)}</span>
          <ChevronDown className="w-3.5 h-3.5 rotate-180 text-muted-foreground" />
        </span>
      </button>
      <div className="flex h-1.5 w-full gap-0.5 overflow-hidden rounded-full bg-muted">
        {parts
          .filter((x) => x.value > 0)
          .map((x) => (
            <div key={x.label} className={x.dot} style={{ width: `${(x.value / recon.total) * 100}%` }} />
          ))}
      </div>
      <div className="grid grid-cols-3 gap-1.5 text-center">
        {parts.map((x) => (
          <div key={x.label} title={x.hint} className="rounded-md bg-background border px-1 py-1">
            <div className="flex items-center justify-center gap-1 text-[10px] text-muted-foreground leading-none whitespace-nowrap">
              <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${x.dot}`} />
              {x.label}
            </div>
            <div className="text-sm font-bold tabular-nums mt-1 leading-none">{num(x.value)}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

/** توزيع الطلبات الفعلية: شريط نسب ثم شارة لكل حالة فيها طلبات. */
function RealOrdersBreakdown({ orders, total }: { orders: RealOrders; total: number }) {
  if (total === 0)
    return <p className="text-[11px] text-muted-foreground text-center -mt-1">لا طلبات للمنتج في هذه الفترة.</p>;
  const present = REAL_ORDER_STATUSES.filter((key) => orders[key] > 0);
  return (
    <div className="space-y-2 -mt-0.5">
      <div className="flex h-1.5 w-full gap-0.5 overflow-hidden rounded-full">
        {present.map((key) => (
          <div key={key} className={`${REAL_ORDER_STYLES[key].dot} first:rounded-s-full last:rounded-e-full`} style={{ width: `${(orders[key] / total) * 100}%` }} />
        ))}
      </div>
      <div className="flex flex-wrap gap-1">
        {present.map((key) => {
          const st = REAL_ORDER_STYLES[key];
          return (
            <span key={key} className="inline-flex items-center gap-1 rounded-full border bg-background px-2 py-0.5 text-[11px] leading-none">
              <span className={`w-1.5 h-1.5 rounded-full ${st.dot}`} />
              <span className="text-muted-foreground">{st.label}</span>
              <span className={`font-bold tabular-nums ${st.text}`}>{num(orders[key])}</span>
            </span>
          );
        })}
      </div>
    </div>
  );
}

/** خانة رقم صغيرة في شريط المقاييس أسفل البطاقة. */
function Metric({ label, value, accent }: { label: string; value: string; accent?: "ok" | "warn" }) {
  const tone =
    accent === "ok"
      ? "text-green-600 dark:text-green-400"
      : accent === "warn"
        ? "text-amber-600 dark:text-amber-500"
        : "";
  return (
    <div className="px-1 py-2 min-w-0">
      <p className="text-[10px] text-muted-foreground leading-none truncate">{label}</p>
      <p className={`text-[13px] font-semibold tabular-nums mt-1 truncate ${tone}`} dir="ltr">{value}</p>
    </div>
  );
}
