/**
 * تفصيل ربح منتج: من كل طلب إلى كل حملة وكل إضافة. وحدة خالصة (بلا قاعدة بيانات)
 * تُستخدم في صفحة الأرباح على العميل والخادم. كل المبالغ بوحدة «الألف د.ع».
 *
 * ربح الطلب = سعر الطلب الكلي − كلفة التوصيل − كلفة البضاعة − كلفة الإضافات.
 * الخصم مضمَّن أصلاً في سعر الطلب الكلي، وكلفة التوصيل هي المحفوظة في الطلب من
 * إعدادات التوصيل وقت تسجيله. صافي الحملة = ربح طلباتها − صرفها.
 */

type MoneyOrder = { totalPrice: unknown; actualShippingCost: unknown };
type MoneyItem = {
  qty: number;
  price: unknown;
  lineTotal?: unknown;
  addons: { price: unknown; qty: number }[];
};

/** قيمة البند قبل التوزيع: سعر المنتج بعد العروض + إضافاته. */
export const itemRawValue = (i: MoneyItem) =>
  Number(i.lineTotal ?? Number(i.price) * i.qty) + i.addons.reduce((s, a) => s + Number(a.price) * a.qty, 0);

/** نصيب بند من سعر الطلب ومن توصيله — طلب فيه عدة منتجات يُوزَّع حسب قيمة كل بند. */
export function itemMoney(order: MoneyOrder, items: MoneyItem[], item: MoneyItem) {
  const raw = items.reduce((s, i) => s + itemRawValue(i), 0);
  if (raw <= 0) return { collected: itemRawValue(item), delivery: 0 };
  const share = itemRawValue(item) / raw;
  return { collected: share * Number(order.totalPrice), delivery: share * Number(order.actualShippingCost) };
}

export type ProfitStatus = "home" | "pending" | "completed" | "returned" | "returnReceived";
export type ProfitOrder = {
  id: string;
  /** لحظة إنشاء الطلب (ms). */
  t: number;
  customer: string;
  governorate: string;
  status: ProfitStatus;
  /** صفر = «إضافات فقط». */
  qty: number;
  collected: number;
  delivery: number;
  goodsCost: number;
  addons: { name: string; qty: number; price: number; cost: number }[];
};

const sum = <T,>(list: T[], f: (x: T) => number) => list.reduce((s, x) => s + f(x), 0);
export const addonCostOf = (o: ProfitOrder) => sum(o.addons, (a) => a.cost * a.qty);
export const addonProfitOf = (o: ProfitOrder) => sum(o.addons, (a) => (a.price - a.cost) * a.qty);
export const orderProfit = (o: ProfitOrder) => o.collected - o.delivery - o.goodsCost - addonCostOf(o);

const isDone = (o: ProfitOrder) => o.status === "completed";
/** لم يكتمل بعد: ربحه «متوقع» لا محقَّق. الراجع لا ربح له ولا خسارة. */
const isOpen = (o: ProfitOrder) => o.status === "home" || o.status === "pending";

export type ProfitTotals = ReturnType<typeof profitTotals>;
/** مجاميع الطلبات المكتملة — ربحها يساوي «صافي الربح» في جدول المنتجات. */
export function profitTotals(orders: ProfitOrder[]) {
  const done = orders.filter(isDone);
  const withAddons = done.filter((o) => o.addons.length > 0);
  const without = done.filter((o) => o.addons.length === 0);
  const avg = (l: ProfitOrder[]) => (l.length ? sum(l, orderProfit) / l.length : null);
  return {
    orders: done.length,
    collected: sum(done, (o) => o.collected),
    delivery: sum(done, (o) => o.delivery),
    goodsCost: sum(done, (o) => o.goodsCost),
    addonCost: sum(done, addonCostOf),
    addonProfit: sum(done, addonProfitOf),
    profit: sum(done, orderProfit),
    avgProfit: avg(done),
    avgWithAddons: avg(withAddons),
    avgWithoutAddons: avg(without),
    withAddons: withAddons.length,
  };
}

export type Verdict = "win" | "even" | "open" | "loss";
/** ±10% من الصرف = متعادلة. الخاسرة التي تغطيها طلباتها غير المكتملة «لم تتضح بعد». */
export function campaignVerdict(net: number, spend: number, expected: number): Verdict {
  const band = spend * 0.1;
  if (net > band) return "win";
  if (net >= -band) return "even";
  return net + expected >= -band ? "open" : "loss";
}

export type CampaignProfit = {
  id: string;
  counts: Record<ProfitStatus, number>;
  orders: number;
  /** طلبات وصلت وأكثر من حملة تعمل — ربحها مقسوم بالتساوي. */
  shared: number;
  /** حصة الحملة من الطلبات بعد قسمة المشترك — تُجمع بلا تكرار. */
  weight: number;
  productProfit: number;
  addonProfit: number;
  profit: number;
  expected: number;
  openOrders: number;
};

function emptyRow(id: string): CampaignProfit {
  return {
    id,
    counts: { home: 0, pending: 0, completed: 0, returned: 0, returnReceived: 0 },
    orders: 0, shared: 0, weight: 0, productProfit: 0, addonProfit: 0, profit: 0, expected: 0, openOrders: 0,
  };
}

/**
 * توزيع أرباح الطلبات على الحملات. `links`: لكل طلب الحملات التي كانت تعمل لحظة
 * وصوله. الطلب المشترك يُقسم بالتساوي، فمجموع الحملات + «خارج الحملات» = ربح المنتج.
 */
export function campaignProfits(orders: ProfitOrder[], campaignIds: string[], links: Record<string, string[]>) {
  const rows = new Map(campaignIds.map((id) => [id, emptyRow(id)]));
  const outside = emptyRow("outside");
  for (const o of orders) {
    const hits = linkedCampaigns(o, links).filter((id) => rows.has(id));
    const targets = hits.length ? hits.map((id) => rows.get(id)!) : [outside];
    const w = 1 / targets.length;
    for (const r of targets) {
      r.counts[o.status] += 1;
      r.orders += 1;
      r.weight += w;
      if (hits.length > 1) r.shared += 1;
      if (isDone(o)) {
        r.addonProfit += addonProfitOf(o) * w;
        r.productProfit += (orderProfit(o) - addonProfitOf(o)) * w;
        r.profit += orderProfit(o) * w;
      } else if (isOpen(o)) {
        r.expected += orderProfit(o) * w;
        r.openOrders += 1;
      }
    }
  }
  return { campaigns: rows, outside };
}

/** «إضافات فقط» ليست طلباً للمنتج فلا تُنسب لحملته. */
export const linkedCampaigns = (o: ProfitOrder, links: Record<string, string[]>) => (o.qty > 0 ? links[o.id] ?? [] : []);

export type AddonProfit = {
  name: string;
  qty: number;
  orders: number;
  revenue: number;
  cost: number;
  profit: number;
  /** فترات السعر والكلفة: ربح القطعة يتغيّر مع كل وجبة. */
  tiers: { price: number; cost: number; qty: number; profit: number; from: number; to: number }[];
};

/** ربح كل إضافة من الطلبات المكتملة، مفصّلاً حسب كلفة الوجبة وسعر البيع. */
export function addonProfits(orders: ProfitOrder[]): AddonProfit[] {
  const out = new Map<string, AddonProfit & { ids: Set<string> }>();
  for (const o of orders.filter(isDone)) {
    for (const a of o.addons) {
      let row = out.get(a.name);
      if (!row) out.set(a.name, (row = { name: a.name, qty: 0, orders: 0, revenue: 0, cost: 0, profit: 0, tiers: [], ids: new Set() }));
      const profit = (a.price - a.cost) * a.qty;
      row.ids.add(o.id);
      row.orders = row.ids.size;
      row.qty += a.qty;
      row.revenue += a.price * a.qty;
      row.cost += a.cost * a.qty;
      row.profit += profit;
      let tier = row.tiers.find((x) => x.price === a.price && x.cost === a.cost);
      if (!tier) row.tiers.push((tier = { price: a.price, cost: a.cost, qty: 0, profit: 0, from: o.t, to: o.t }));
      tier.qty += a.qty;
      tier.profit += profit;
      tier.from = Math.min(tier.from, o.t);
      tier.to = Math.max(tier.to, o.t);
    }
  }
  return [...out.values()]
    .map(({ name, qty, orders, revenue, cost, profit, tiers }) => ({ name, qty, orders, revenue, cost, profit, tiers: tiers.sort((a, b) => a.from - b.from) }))
    .sort((a, b) => b.profit - a.profit);
}
