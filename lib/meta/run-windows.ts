import { graphGetAll } from "./graph";
import type { InsightsPeriod } from "./insights";
import { timeQuery } from "./insights-period";

/**
 * فترات تشغيل الحملة الفعلية — الساعات التي صرفت فيها فعلاً، من تقارير Meta
 * الساعية (بتوقيت الحساب). تُستعمل لعدّ الطلبات الفعلية التي وصلت أثناء تشغيل
 * الحملة فقط، لا كل طلبات المنتج في الفترة.
 *
 * - الساعة التي فيها صرف تُعدّ كاملة (صرف بدأ 15:20 يُحتسب من 15:00).
 * - Meta تُسقط الساعات بلا عرض (غالباً ليلاً) والحملة ما زالت تعمل، لذا نصل
 *   الفترات التي تفصلها فجوة ≤ GAP_HOURS؛ الفجوة الأطول = الحملة أُطفئت.
 * - التقارير الساعية لا تتوفر لأكثر من ~13 شهراً؛ لليوم الذي فيه صرف يومي بلا
 *   بيانات ساعية نعدّ اليوم كاملاً.
 */

export type Window = [start: number, end: number]; // لحظات ms، end حصري
const HOUR = 3600_000;
export const GAP_HOURS = 3;

type HourRow = { campaign_id?: string; date_start?: string; spend?: string; hourly_stats_aggregated_by_advertiser_time_zone?: string };
type DayRow = { campaign_id?: string; date_start?: string; spend?: string };

/** بداية ساعة/يوم بتوقيت الحساب كلحظة UTC. */
function localInstant(day: string, hour: number, offsetHours: number): number {
  const [y, m, d] = day.split("-").map(Number);
  return Date.UTC(y, m - 1, d, hour) - offsetHours * HOUR;
}

/** دمج فترات مرتّبة أو غير مرتّبة، مع وصل الفجوات القصيرة. */
export function mergeWindows(ws: Window[], gapMs = GAP_HOURS * HOUR): Window[] {
  const sorted = [...ws].sort((a, b) => a[0] - b[0]);
  const out: Window[] = [];
  for (const [s, e] of sorted) {
    const last = out[out.length - 1];
    if (last && s - last[1] <= gapMs) last[1] = Math.max(last[1], e);
    else out.push([s, e]);
  }
  return out;
}

/** فترات تشغيل كل حملة من الصفوف الساعية واليومية. */
export function buildRunWindows(hourly: HourRow[], daily: DayRow[], offsetHours: number): Map<string, Window[]> {
  const raw = new Map<string, Window[]>();
  const hourlyDays = new Set<string>(); // campaign:day التي لها بيانات ساعية
  const push = (cid: string, w: Window) => (raw.get(cid) ?? raw.set(cid, []).get(cid)!).push(w);

  for (const r of hourly) {
    if (!r.campaign_id || !r.date_start || !(Number(r.spend) > 0)) continue;
    const hour = Number(r.hourly_stats_aggregated_by_advertiser_time_zone?.slice(0, 2));
    if (!Number.isFinite(hour)) continue;
    const s = localInstant(r.date_start, hour, offsetHours);
    push(r.campaign_id, [s, s + HOUR]);
    hourlyDays.add(`${r.campaign_id}:${r.date_start}`);
  }
  for (const r of daily) {
    if (!r.campaign_id || !r.date_start || !(Number(r.spend) > 0)) continue;
    if (hourlyDays.has(`${r.campaign_id}:${r.date_start}`)) continue;
    const s = localInstant(r.date_start, 0, offsetHours);
    push(r.campaign_id, [s, s + 24 * HOUR]);
  }
  const out = new Map<string, Window[]>();
  for (const [cid, ws] of raw) out.set(cid, mergeWindows(ws));
  return out;
}

/**
 * الحملة النشطة الآن: التقرير الساعي متأخر قليلاً، فنمدّ آخر فترة حتى الآن
 * إن انتهت قبل ≤ GAP_HOURS — كي لا تسقط طلبات الساعة الجارية.
 */
export function extendActive(ws: Window[], now: number): Window[] {
  if (!ws.length) return ws;
  const out = ws.map((w) => [...w] as Window);
  const last = out[out.length - 1];
  if (now - last[1] <= GAP_HOURS * HOUR && now > last[1]) last[1] = now;
  return out;
}

/** هل اللحظة داخل إحدى الفترات (مرتّبة). */
export function inWindows(t: number, ws: Window[]): boolean {
  for (const [s, e] of ws) {
    if (t < s) return false;
    if (t < e) return true;
  }
  return false;
}

/**
 * فترات التشغيل لكل حملات الحساب (actId) أو لحملة واحدة (campaignId) في الفترة.
 * طلبان: ساعي ويومي (الأخير احتياط للأيام الأقدم من حدّ البيانات الساعية).
 */
export async function fetchRunWindows(
  target: string,
  token: string,
  period: InsightsPeriod,
  offsetHours: number,
): Promise<Map<string, Window[]>> {
  const base = { level: "campaign", fields: "campaign_id,spend", time_increment: "1", ...timeQuery(period) };
  const [hourly, daily] = await Promise.all([
    graphGetAll<HourRow>(`${target}/insights`, token, {
      ...base,
      breakdowns: "hourly_stats_aggregated_by_advertiser_time_zone",
    }, "500"),
    graphGetAll<DayRow>(`${target}/insights`, token, base, "500"),
  ]);
  return buildRunWindows(hourly, daily, offsetHours);
}

/** عدّ الطلبات (لحظة إنشائها وحالتها) الواقعة داخل فترات التشغيل حسب الحالة. */
export function tallyInWindows<K extends string>(
  orders: { t: number; status: string }[],
  ws: Window[],
  keys: readonly K[],
): Record<K, number> {
  const out = Object.fromEntries(keys.map((k) => [k, 0])) as Record<K, number>;
  for (const o of orders)
    if ((keys as readonly string[]).includes(o.status) && inWindows(o.t, ws)) out[o.status as K] += 1;
  return out;
}

/**
 * مطابقة طلبات منتج مع حملاته: كل الطلبات، ما وصل أثناء تشغيل حملة واحدة على
 * الأقل، وما وصل والحملات كلها مطفأة، وعدد الطلبات المعدودة في أكثر من حملة
 * (تشغيل متزامن) — ليتّضح لماذا لا يساوي مجموع أعمدة الحملات عدد طلبات المنتج.
 */
export function reconcileOrders<K extends string>(
  orders: { t: number; status: string }[],
  campaignWindows: Window[][],
  keys: readonly K[],
): { total: Record<K, number>; inside: Record<K, number>; outside: Record<K, number>; overlap: number } {
  const zero = () => Object.fromEntries(keys.map((k) => [k, 0])) as Record<K, number>;
  const total = zero();
  const inside = zero();
  const outside = zero();
  let overlap = 0;
  for (const o of orders) {
    if (!(keys as readonly string[]).includes(o.status)) continue;
    const k = o.status as K;
    total[k] += 1;
    const hits = campaignWindows.filter((ws) => inWindows(o.t, ws)).length;
    if (hits > 0) inside[k] += 1;
    else outside[k] += 1;
    if (hits > 1) overlap += hits - 1;
  }
  return { total, inside, outside, overlap };
}
