"use server";

import { prisma } from "@/db/prisma";
import { auth } from "@/auth";
import { requireAdministrator } from "@/lib/authorization";
import {
  getAllAdAccounts,
  getAccountInsight,
  setAdRunning,
  setCampaignRunning,
  type AccountInsight,
  type AdInsightsResult,
  type InsightsPeriod,
  type RealOrders,
  REAL_ORDER_STATUSES,
} from "@/lib/meta/insights";
import { graphGet } from "@/lib/meta/graph";
import { extendActive, fetchRunWindows, reconcileOrders, tallyInWindows, type Window } from "@/lib/meta/run-windows";
import { insightsPeriodRange } from "@/lib/meta/insights-period";

async function requireAdmin() {
  await requireAdministrator();
}

/**
 * أداء الإعلانات عبر كل الحسابات الإعلانية للفترة المختارة.
 * activeOnly: يقصر القائمة على الحسابات التي فيها إعلانات نشطة الآن، وإعلاناتها
 * على النشطة فقط. (لا يُطبَّق على ملخّص الحساب — فهو تاريخي للفترة.)
 */
export async function getAdInsights(input: {
  datePreset?: string;
  since?: string;
  until?: string;
  activeOnly: boolean;
}): Promise<AdInsightsResult> {
  await requireAdmin();
  const empty = {
    accounts: [],
    totals: {
      spend: 0,
      purchases: 0,
      messages: 0,
      currency: null,
      accountsShown: 0,
      accountsTotal: 0,
    },
    generatedAt: new Date().toISOString(),
  };

  const conn = await prisma.metaConnection.findUnique({ where: { id: "default" } });
  if (!conn?.userAccessToken)
    return { ok: false, message: "لا يوجد اتصال بـ Meta", activeOnly: input.activeOnly, ...empty };

  const token = conn.userAccessToken;
  const period: InsightsPeriod = {
    datePreset: input.datePreset,
    since: input.since,
    until: input.until,
  };

  let accounts;
  try {
    accounts = await getAllAdAccounts(token);
  } catch (e) {
    return {
      ok: false,
      message: `تعذّر جلب الحسابات الإعلانية: ${(e as Error).message}`,
      activeOnly: input.activeOnly,
      ...empty,
    };
  }

  const rows = await Promise.all(
    accounts.map((acc) => getAccountInsight(acc, token, period, input.activeOnly)),
  );

  // إثراء الحملات بالمنتج المرتبط (ربط يدوي CampaignProductMap أو إطلاقات النظام
  // عبر destinationUrl/SocialPost) — لرؤية ROI لكل حملة-منتج في تبويب الأداء.
  let campaignProducts: Map<string, { productId: string; name: string; auto: boolean }> | null = null;
  try {
    const { buildCampaignProductMap } = await import("@/lib/meta/adspend");
    const resolve = await buildCampaignProductMap();
    const ids = [...new Set([...resolve.values()].map((v) => v.productId))];
    const prods = ids.length
      ? await prisma.product.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })
      : [];
    const nameOf = new Map(prods.map((p) => [p.id, p.name]));
    const manualIds = new Set(
      (await prisma.campaignProductMap.findMany({ select: { campaignId: true } })).map((m) => m.campaignId),
    );
    campaignProducts = new Map();
    for (const [campaignId, v] of resolve) {
      const name = nameOf.get(v.productId);
      if (name)
        campaignProducts.set(campaignId, { productId: v.productId, name, auto: !manualIds.has(campaignId) });
    }
  } catch {
    campaignProducts = null; // الفشل غير حاجز — الأداء يعمل بلا أسماء المنتجات
  }
  if (campaignProducts) {
    for (const acc of rows) {
      for (const camp of acc.campaigns) {
        const p = campaignProducts.get(camp.id);
        if (p) {
          camp.productName = p.name;
          camp.productAuto = p.auto;
        }
      }
    }
    // الطلبات الفعلية (الرئيسية/معلق/مكتمل/راجع/استلام مرتجع) التي وصلت أثناء
    // تشغيل الحملة فعلاً فقط — ساعات صرفها داخل الفترة — مع مطابقة طلبات المنتج:
    // هذه الحملة + حملات أخرى للمنتج + خارج الحملات = كل طلبات المنتج في الفترة.
    // غير حاجز: بلا فترات تشغيل أو عند الفشل تظهر البطاقة بلا العدد.
    try {
      await attachRealOrders(rows, campaignProducts, period);
    } catch {
      // غير حاجز
    }
  }
  for (const acc of rows) {
    delete acc.runWindowsAll; // للخادم فقط
    for (const camp of acc.campaigns) delete camp.runWindows;
  }

  const visible = input.activeOnly
    ? rows.filter((r) => r.activeCount > 0)
    : rows;
  // الحسابات ذات الأسماء العربية تأتي في النهاية، ثم ترتيب أبجدي داخل كل مجموعة
  // (مع وعي بالأرقام: A2 قبل A10).
  const arabicLast = (name: string) =>
    /[؀-ۿ]/.test(name.trim().charAt(0)) ? 1 : 0;
  visible.sort(
    (a, b) =>
      arabicLast(a.name) - arabicLast(b.name) ||
      a.name.localeCompare(b.name, "ar", { numeric: true, sensitivity: "base" }),
  );

  const currencies = new Set(visible.map((r) => r.currency));
  const currency = currencies.size === 1 ? [...currencies][0] : null;

  return {
    ok: true,
    activeOnly: input.activeOnly,
    accounts: visible,
    totals: {
      spend: visible.reduce((s, r) => s + r.spend, 0),
      purchases: visible.reduce((s, r) => s + r.purchase.count, 0),
      messages: visible.reduce((s, r) => s + r.message.count, 0),
      currency,
      accountsShown: visible.length,
      accountsTotal: rows.length,
    },
    generatedAt: new Date().toISOString(),
  };
}

/** المنتجات المتاحة لربط حملة بها من بطاقة الحملة (غير المؤرشفة، بالاسم). */
export async function getLinkableProducts(): Promise<{ id: string; name: string }[]> {
  await requireAdmin();
  return prisma.product.findMany({
    where: { isArchived: false },
    select: { id: true, name: true },
    orderBy: { name: "asc" },
  });
}

/**
 * ربط حملة بمنتج مباشرة من بطاقة الحملة — نفس ربط صفحة المصاريف (ينقل صرفها
 * المحفوظ للمنتج)، ثم يعيد اسم المنتج وطلباته الفعلية للفترة لتحديث البطاقة فوراً.
 */
export async function linkCampaignToProduct(input: {
  campaignId: string;
  campaignName: string | null;
  productId: string;
  period: InsightsPeriod;
}): Promise<
  | { success: true; message: string; productName: string; realOrders?: RealOrders }
  | { success: false; message: string }
> {
  await requireAdmin();
  const { linkCampaignsBulk } = await import("@/lib/actions/adspend.actions");
  const r = await linkCampaignsBulk([
    { campaignId: input.campaignId, campaignName: input.campaignName, productId: input.productId },
  ]);
  if (!r.success) return { success: false, message: r.message };
  const product = await prisma.product.findUnique({ where: { id: input.productId }, select: { name: true } });
  let realOrders: RealOrders | undefined;
  try {
    const conn = await prisma.metaConnection.findUnique({ where: { id: "default" } });
    const token = conn?.userAccessToken;
    if (token) {
      const camp = await graphGet<{ account_id?: string; effective_status?: string }>(input.campaignId, token, {
        fields: "account_id,effective_status",
      });
      const acc = await graphGet<{ timezone_offset_hours_utc?: number }>(`act_${camp.account_id}`, token, {
        fields: "timezone_offset_hours_utc",
      });
      const map = await fetchRunWindows(input.campaignId, token, input.period, Number(acc.timezone_offset_hours_utc ?? 3));
      let windows = map.get(input.campaignId) ?? [];
      if (camp.effective_status === "ACTIVE") windows = extendActive(windows, Date.now());
      [realOrders] = await countRealOrders([{ productId: input.productId, windows }]);
    }
  } catch {
    // العدّ غير حاجز — الربط تم، وتظهر البطاقة بلا العدد
  }
  return { success: true, message: r.message, productName: product?.name ?? "", realOrders };
}

/**
 * لكل (منتج، فترات تشغيل حملة): عدد الطلبات غير المؤرشفة للمنتج حسب الحالة
 * (الرئيسية، م: معلق، م: مكتمل، م: راجع، م: استلام مرتجع) المُنشأة داخل فترات
 * التشغيل. الطلب يُعدّ مرة واحدة لكل منتج فيه. استعلام واحد لكل المنتجات.
 */
async function countRealOrders(targets: { productId: string; windows: Window[] }[]): Promise<RealOrders[]> {
  const all = targets.flatMap((t) => t.windows);
  if (all.length === 0) return targets.map(() => tallyInWindows([], [], REAL_ORDER_STATUSES));
  const byProduct = await loadProductOrders(
    targets.map((t) => t.productId),
    new Date(Math.min(...all.map((w) => w[0]))),
    new Date(Math.max(...all.map((w) => w[1]))),
  );
  return targets.map((t) => tallyInWindows(byProduct.get(t.productId) ?? [], t.windows, REAL_ORDER_STATUSES));
}

/** يملأ realOrders وorderRecon لكل حملة مرتبطة بمنتج (انظر getAdInsights). */
async function attachRealOrders(
  rows: AccountInsight[],
  campaignProducts: Map<string, { productId: string }>,
  period: InsightsPeriod,
) {
  // فترات تشغيل كل الحملات عبر الحسابات — المعروضة بنسختها الممدودة للنشطة.
  const allWindows = new Map<string, Window[]>();
  let complete = true;
  for (const acc of rows) {
    if (!acc.runWindowsAll) complete = false;
    else for (const [cid, ws] of acc.runWindowsAll) allWindows.set(cid, ws);
  }
  for (const acc of rows) for (const c of acc.campaigns) if (c.runWindows) allWindows.set(c.id, c.runWindows);

  const windowsByProduct = new Map<string, Window[][]>();
  for (const [cid, ws] of allWindows) {
    const p = campaignProducts.get(cid);
    if (!p || ws.length === 0) continue;
    const list = windowsByProduct.get(p.productId) ?? [];
    list.push(ws);
    windowsByProduct.set(p.productId, list);
  }

  const targets = rows
    .flatMap((acc) => acc.campaigns)
    .flatMap((camp) => {
      const p = campaignProducts.get(camp.id);
      return p && camp.runWindows ? [{ camp, productId: p.productId, windows: camp.runWindows }] : [];
    });
  if (!targets.length) return;
  const { from, to } = insightsPeriodRange(period);
  const orders = await loadProductOrders(targets.map((t) => t.productId), from, to);
  const sum = (o: RealOrders) => REAL_ORDER_STATUSES.reduce((n, k) => n + o[k], 0);
  for (const t of targets) {
    const list = orders.get(t.productId) ?? [];
    t.camp.realOrders = tallyInWindows(list, t.windows, REAL_ORDER_STATUSES);
    if (!complete) continue;
    const rec = reconcileOrders(list, windowsByProduct.get(t.productId) ?? [], REAL_ORDER_STATUSES);
    const total = sum(rec.total);
    const inside = sum(rec.inside);
    t.camp.orderRecon = { total, others: inside - sum(t.camp.realOrders), outside: total - inside };
  }
}

/** طلبات المنتجات الفعلية غير المؤرشفة المُنشأة في [from, to) — كل طلب مرة واحدة لكل منتج. */
async function loadProductOrders(
  productIds: string[],
  from: Date | null,
  to: Date,
): Promise<Map<string, { t: number; status: string }[]>> {
  const items = await prisma.orderItem.findMany({
    where: {
      productId: { in: [...new Set(productIds)] },
      order: {
        status: { in: [...REAL_ORDER_STATUSES] },
        isArchived: false,
        createdAt: { ...(from ? { gte: from } : {}), lt: to },
      },
    },
    select: { productId: true, orderId: true, order: { select: { status: true, createdAt: true } } },
  });
  const byProduct = new Map<string, { t: number; status: string }[]>();
  const seen = new Set<string>();
  for (const it of items) {
    const key = `${it.productId}:${it.orderId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const list = byProduct.get(it.productId) ?? [];
    list.push({ t: it.order.createdAt.getTime(), status: it.order.status });
    byProduct.set(it.productId, list);
  }
  return byProduct;
}

/**
 * تشغيل/إطفاء حملة إعلانية كاملة من لوحة الأداء.
 * - التشغيل: يفعّل الحملة ثم مجموعاتها وإعلاناتها (المطلوب لكون إعلانات النظام
 *   تُنشأ والسلسلة كلها موقوفة) — تخطي المرفوض/قيد المراجعة.
 * - الإطفاء: يوقف الحملة فقط، فيتوقف عرض كل إعلاناتها دفعة واحدة.
 */
export async function setCampaignActive(
  campaignId: string,
  active: boolean,
): Promise<{ success: boolean; message: string; status?: string }> {
  await requireAdmin();
  const conn = await prisma.metaConnection.findUnique({ where: { id: "default" } });
  if (!conn?.userAccessToken)
    return { success: false, message: "لا يوجد اتصال بـ Meta" };
  try {
    const status = await setCampaignRunning(
      campaignId,
      conn.userAccessToken,
      active,
    );
    if (!active)
      return {
        success: true,
        status: "CAMPAIGN_PAUSED",
        message: "أُوقفت الحملة — توقف عرض كل إعلاناتها.",
      };
    const problem = ["DISAPPROVED", "WITH_ISSUES", "PENDING_REVIEW"].includes(
      status,
    );
    const PROB_AR: Record<string, string> = {
      DISAPPROVED: "مرفوضة",
      WITH_ISSUES: "بها مشكلة",
      PENDING_REVIEW: "قيد المراجعة",
    };
    return {
      success: true,
      status: status === "IN_PROCESS" ? "ACTIVE" : status,
      message: problem
        ? `فُعّلت الحملة لكن حالتها: ${PROB_AR[status]}.`
        : "فُعّلت الحملة مع مجموعاتها وإعلاناتها — بدأ العرض والصرف.",
    };
  } catch (e) {
    return {
      success: false,
      message: `تعذّر تغيير حالة الحملة: ${(e as Error).message}`,
    };
  }
}
/**
 * تشغيل/إطفاء إعلان مباشرةً. التشغيل يفعّل الحملة والمجموعة والإعلان (فيبدأ العرض
 * والصرف الفعلي)؛ الإطفاء يوقف الإعلان فقط.
 */
export async function setAdActive(
  adId: string,
  active: boolean,
): Promise<{ success: boolean; message: string; status?: string }> {
  await requireAdmin();
  const conn = await prisma.metaConnection.findUnique({ where: { id: "default" } });
  if (!conn?.userAccessToken)
    return { success: false, message: "لا يوجد اتصال بـ Meta" };
  try {
    const status = await setAdRunning(adId, conn.userAccessToken, active);
    // الإطفاء: نعرف أنه أُوقف (قد تُرجع Meta IN_PROCESS لحظياً). التشغيل:
    // IN_PROCESS يعني «قيد المعالجة» بعد التفعيل — نعامله كنشط؛ ونُبرز المشاكل فقط.
    if (!active)
      return { success: true, status: "PAUSED", message: "تم إيقاف الإعلان." };
    const problem = ["DISAPPROVED", "WITH_ISSUES", "PENDING_REVIEW"].includes(
      status,
    );
    const PROB_AR: Record<string, string> = {
      DISAPPROVED: "مرفوض",
      WITH_ISSUES: "به مشكلة",
      PENDING_REVIEW: "قيد المراجعة",
    };
    return {
      success: true,
      status: status === "IN_PROCESS" ? "ACTIVE" : status,
      message: problem
        ? `فُعّل الإعلان لكن حالته: ${PROB_AR[status]}.`
        : "تم تشغيل الإعلان — سيبدأ العرض والصرف.",
    };
  } catch (e) {
    return {
      success: false,
      message: `تعذّر تغيير حالة الإعلان: ${(e as Error).message}`,
    };
  }
}

/**
 * الطلبات الفعلية لكل حملة من حملات منتج في صفحة الأرباح — نفس منطق بطاقات
 * الأداء: طلبات المنتج التي وصلت أثناء تشغيل الحملة فعلاً (ساعات صرفها) داخل
 * الفترة [since, until] (أيام بغداد، شاملة). null لحملة تعذّر جلب فترات تشغيلها.
 */
export async function getCampaignRealOrders(input: {
  productId: string;
  campaignIds: string[];
  since: string;
  until: string;
}): Promise<CampaignOrdersResult> {
  await requireAdmin();
  const ids = [...new Set(input.campaignIds)].slice(0, 100);
  const out: CampaignOrdersResult = {
    campaigns: Object.fromEntries(ids.map((id) => [id, null])),
    summary: null,
  };
  const conn = await prisma.metaConnection.findUnique({ where: { id: "default" } });
  const token = conn?.userAccessToken;
  if (!token || !ids.length || !/^\d{4}-\d{2}-\d{2}$/.test(input.since) || !/^\d{4}-\d{2}-\d{2}$/.test(input.until))
    return out;

  const tzByAccount = new Map(
    (await getAllAdAccounts(token).catch(() => [])).map((a) => [a.accountId, a.tzOffset]),
  );
  const period: InsightsPeriod = { since: input.since, until: input.until };
  const withRetry = <T,>(f: () => Promise<T>) =>
    f().catch(async () => {
      await new Promise((r) => setTimeout(r, 1500));
      return f();
    });

  const resolved = await Promise.all(
    ids.map(async (id) => {
      try {
        const camp = await withRetry(() =>
          graphGet<{ account_id?: string; effective_status?: string }>(id, token, {
            fields: "account_id,effective_status",
          }),
        );
        const tz = tzByAccount.get(camp.account_id ?? "") ?? 3;
        const map = await withRetry(() => fetchRunWindows(id, token, period, tz));
        let windows = map.get(id) ?? [];
        if (camp.effective_status === "ACTIVE") windows = extendActive(windows, Date.now());
        return { id, windows };
      } catch {
        return null; // غير حاجز — تظهر الحملة بلا عدد
      }
    }),
  );
  const targets = resolved.filter((r): r is { id: string; windows: Window[] } => r !== null);
  const { from, to } = insightsPeriodRange(period);
  const orders = (await loadProductOrders([input.productId], from, to)).get(input.productId) ?? [];
  for (const t of targets) out.campaigns[t.id] = tallyInWindows(orders, t.windows, REAL_ORDER_STATUSES);
  out.summary = {
    ...reconcileOrders(
      orders,
      targets.map((t) => t.windows),
      REAL_ORDER_STATUSES,
    ),
    partial: targets.length < ids.length,
  };
  return out;
}

export type CampaignOrdersResult = {
  /** طلبات كل حملة أثناء تشغيلها — null لحملة تعذّر جلب أوقاتها. */
  campaigns: Record<string, RealOrders | null>;
  /**
   * مطابقة المنتج في الفترة: كل طلباته، ما وصل أثناء تشغيل حملة، ما وصل خارجها،
   * وعدد الطلبات الإضافية المعدودة في أكثر من حملة. partial = حملة أو أكثر تعذّر
   * جلب أوقاتها (فقد يُحسب جزء من «أثناء الحملات» خارجها).
   */
  summary: {
    total: RealOrders;
    inside: RealOrders;
    outside: RealOrders;
    overlap: number;
    partial: boolean;
  } | null;
};
