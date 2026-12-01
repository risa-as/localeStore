import { auth } from "@/auth";
import ProfitDatePicker from "@/components/admin/profit-date-picker";
import ProfitDashboard from "@/components/admin/profit/profit-dashboard";
import { getOrderProfitStats } from "@/lib/actions/order.actions";
import { getExpenseStatsForPeriod } from "@/lib/actions/expense.actions";
import {
  getLastSync,
  getProductCampaignBreakdown,
} from "@/lib/actions/adspend.actions";
import { Metadata } from "next";
import { redirect } from "next/navigation";
import { BarChart3 } from "lucide-react";

export const metadata: Metadata = {
  title: "تحليل الأرباح",
};

const ProfitPage = async (props: {
  searchParams: Promise<{ from: string; to: string }>;
}) => {
  const session = await auth();
  if (session?.user?.role !== "admin") redirect("/unauthorized");

  const searchParams = await props.searchParams;

  // Both defaults are normalised to the same midday-UTC form the date picker
  // submits, built from the Iraq-local calendar date (UTC+3).
  //
  // Constructing them with `new Date(y, m, 1)` instead would take local midnight,
  // whose UTC instant falls on the PREVIOUS day — and the downstream day-window
  // helper reads the date via toISOString(), so "this month" silently began a day
  // early and pulled the last day of the previous month into the report.
  const parseDate = (s: string) => new Date(`${s}T12:00:00.000Z`);
  const pad = (n: number) => String(n).padStart(2, "0");
  const now = new Date();
  const iraqNow = new Date(now.getTime() + 3 * 60 * 60 * 1000);
  const iraqYear = iraqNow.getUTCFullYear();
  const iraqMonth = pad(iraqNow.getUTCMonth() + 1);
  const iraqDay = pad(iraqNow.getUTCDate());

  const defaultFrom = searchParams.from
    ? parseDate(searchParams.from)
    : parseDate(`${iraqYear}-${iraqMonth}-01`);
  const defaultTo = searchParams.to
    ? parseDate(searchParams.to)
    : parseDate(`${iraqYear}-${iraqMonth}-${iraqDay}`);

  // Immediately preceding window of the same length, for the delta badges.
  const DAY = 24 * 60 * 60 * 1000;
  const spanMs = Math.max(0, defaultTo.getTime() - defaultFrom.getTime());
  const prevTo = new Date(defaultFrom.getTime() - DAY);
  const prevFrom = new Date(prevTo.getTime() - spanMs);

  const [current, expenseStats, previous, prevExpenses, lastSync] =
    await Promise.all([
      getOrderProfitStats({ from: defaultFrom, to: defaultTo }),
      getExpenseStatsForPeriod(defaultFrom, defaultTo),
      getOrderProfitStats({ from: prevFrom, to: prevTo }),
      getExpenseStatsForPeriod(prevFrom, prevTo),
      // صحّة مزامنة الصرف الإعلاني — مزامنة متوقفة تعني تكلفة إعلانات ناقصة
      // وبالتالي ربحاً مبالغاً فيه، فيجب أن يُقال صراحةً هنا لا في صفحة أخرى.
      getLastSync().catch(() => null),
    ]);

  // تفصيل حملات كل منتج — يُفتح تحت صف المنتج فيُعرف مصدر تكلفة الإعلان.
  const campaignsByProduct = await getProductCampaignBreakdown(
    defaultFrom,
    defaultTo,
  ).catch(() => ({}));

  // «قديمة» = آخر يوم مُزامَن أقدم من يومين (الكرون يومي)، أو آخر تشغيل فشل.
  const DAY_MS = 24 * 60 * 60 * 1000;
  const syncDayMs = lastSync?.date
    ? new Date(`${lastSync.date}T12:00:00.000Z`).getTime()
    : null;
  // نعيد استخدام لقطة الوقت المحسوبة أعلاه بدل استدعاء Date.now() أثناء الرسم.
  const staleDays = syncDayMs
    ? Math.floor((now.getTime() - syncDayMs) / DAY_MS)
    : null;
  const adSyncWarning =
    lastSync && lastSync.ranAt === null
      ? "لم تُشغَّل مزامنة الصرف الإعلاني بعد — تكلفة الإعلانات في هذا التقرير غير مستوردة."
      : lastSync && !lastSync.ok
        ? `فشلت آخر مزامنة للصرف الإعلاني (${lastSync.date ?? ""}) — قد تكون تكلفة الإعلانات ناقصة.`
        : staleDays !== null && staleDays > 2
          ? `آخر مزامنة للصرف الإعلاني كانت قبل ${staleDays} يوماً (${lastSync?.date}) — قد تكون تكلفة الإعلانات ناقصة.`
          : null;

  const {
    productStats,
    dailySeries,
    inconsistentOrders,
    orderSummary,
    fefoActive,
    fefoFallbackQty,
    wholesaleSummary,
  } = current;

  // Previous period, net of that period's own expenses, so the comparison is
  // like-for-like against the current "صافي الربح الحقيقي".
  const prevRevenue = previous.productStats.reduce(
    (s, p) => s + p.totalRevenue,
    0,
  );
  const prevNetProfit =
    previous.productStats.reduce((s, p) => s + p.totalProfit, 0) -
    prevExpenses.totalOverheadCost;
  const comparison =
    previous.orderSummary.totalOrderCount > 0
      ? {
          collected: previous.orderSummary.totalGrossRevenue,
          netProfit: prevNetProfit,
          margin: prevRevenue > 0 ? (prevNetProfit / prevRevenue) * 100 : 0,
          orders: previous.orderSummary.totalOrderCount,
        }
      : null;

  const fromLabel = defaultFrom.toISOString().split("T")[0];
  const toLabel = defaultTo.toISOString().split("T")[0];

  return (
    <div data-admin-profit className="min-w-0 w-full space-y-0 [&_button]:rounded-[10px] [&_input]:rounded-[10px] [&_select]:rounded-[10px]">
      {/* Header — folded into the content area since the admin shell already
          provides the top nav bar. */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-6">
        <div className="flex items-center gap-3">
          <div className="p-2 rounded-[10px] bg-primary/10">
            <BarChart3 className="w-6 h-6 text-primary" />
          </div>
          <div>
            <div className="flex items-center gap-2.5 flex-wrap">
              <h1 className="text-2xl font-bold">تحليل الأرباح</h1>
              <span className="text-xs font-bold px-3 py-1 rounded-[10px] bg-green-500/15 text-green-600 dark:text-green-400">
                {orderSummary.totalOrderCount} طلب مكتمل
              </span>
            </div>
            <p className="text-sm text-muted-foreground">
              أرباح الطلبات المكتملة بحسب تاريخ إنشاء الطلب، بعد التوصيل والتكاليف والمصاريف. الراجع بلا كلفة مالية وفق سياسة المتجر. هذا التقرير لا يمثل كشف تسويات نقدية يومياً.
            </p>
            <p className="mt-2 text-sm font-semibold">الفترة المطبقة على أرقام التقرير: <bdi>{fromLabel}</bdi> إلى <bdi>{toLabel}</bdi></p>
          </div>
        </div>
        <ProfitDatePicker key={`${fromLabel}:${toLabel}`} defaultFrom={fromLabel} defaultTo={toLabel} />
      </div>

      {/* Export lives INSIDE the client dashboard so the Excel file reflects the
          live what-if figures the admin sees on screen, not just the DB values. */}
      <ProfitDashboard
        key={`${fromLabel}:${toLabel}`}
        productStats={productStats}
        dailySeries={dailySeries}
        orderSummary={orderSummary}
        fefoActive={fefoActive}
        fefoFallbackQty={fefoFallbackQty}
        expenses={{
          totalAdCost: expenseStats.totalAdCost,
          totalExpenses: expenseStats.totalExpenses,
          adByProduct: expenseStats.adByProduct,
          expenseByCategory: expenseStats.expenseByCategory,
          importedAdTotalIQD: expenseStats.importedAdTotalIQD,
          replacedManualTotal: expenseStats.replacedManualTotal,
          importedProductIds: expenseStats.importedProductIds,
          droppedNoFxTotal: expenseStats.droppedNoFxTotal,
          droppedNoFxCount: expenseStats.droppedNoFxCount,
        }}
        adSyncWarning={adSyncWarning}
        campaignsByProduct={campaignsByProduct}
        comparison={comparison}
        inconsistentOrders={inconsistentOrders}
        wholesaleSummary={wholesaleSummary}
        exportContext={{
          from: fromLabel,
          to: toLabel,
          summary: orderSummary,
        }}
      />
    </div>
  );
};

export default ProfitPage;
