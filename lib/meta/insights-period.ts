import type { InsightsPeriod } from "./insights";

/** فرق توقيت بغداد عن UTC (بلا توقيت صيفي). */
const BAGHDAD_MS = 3 * 3600_000;
const DAY_MS = 86400_000;

/** منتصف ليل يوم بغداد (yyyy-mm-dd) كلحظة UTC. */
function baghdadMidnight(day: string): Date {
  return new Date(new Date(`${day}T00:00:00.000Z`).getTime() - BAGHDAD_MS);
}

/**
 * يحوّل فترة Meta (date_preset أو since/until) إلى نطاق لحظات بتوقيت بغداد،
 * لعدّ طلبات المتجر في نفس الأيام التي تعدّ فيها Meta عمليات الشراء.
 * مثل Meta: last_7d/last_30d لا تشمل اليوم، وthis_month تشمله.
 * from = null يعني «منذ البداية». to حصري.
 */
export function insightsPeriodRange(
  p: InsightsPeriod,
  now: Date = new Date(),
): { from: Date | null; to: Date } {
  const today = new Date(now.getTime() + BAGHDAD_MS).toISOString().slice(0, 10);
  const todayStart = baghdadMidnight(today);
  const tomorrow = new Date(todayStart.getTime() + DAY_MS);
  const daysAgo = (n: number) => new Date(todayStart.getTime() - n * DAY_MS);

  if (p.since && p.until)
    return {
      from: baghdadMidnight(p.since),
      to: new Date(baghdadMidnight(p.until).getTime() + DAY_MS),
    };

  const monthStart = (y: number, m: number) =>
    baghdadMidnight(new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10));
  const [y, m] = today.split("-").map(Number);

  switch (p.datePreset || "last_30d") {
    case "today":
      return { from: todayStart, to: tomorrow };
    case "yesterday":
      return { from: daysAgo(1), to: todayStart };
    case "last_7d":
      return { from: daysAgo(7), to: todayStart };
    case "this_month":
      return { from: monthStart(y, m - 1), to: tomorrow };
    case "last_month":
      return { from: monthStart(y, m - 2), to: monthStart(y, m - 1) };
    case "maximum":
      return { from: null, to: tomorrow };
    case "last_30d":
    default:
      return { from: daysAgo(30), to: todayStart };
  }
}

/** معاملات الوقت لنقطة /insights (date_preset أو time_range). */
export function timeQuery(p: InsightsPeriod): Record<string, string | undefined> {
  if (p.since && p.until)
    return { time_range: JSON.stringify({ since: p.since, until: p.until }) };
  return { date_preset: p.datePreset || "last_30d" };
}
