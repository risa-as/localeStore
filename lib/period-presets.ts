/** فترات جاهزة للتقارير. كل التواريخ نصوص YYYY-MM-DD بتقويم العراق، بلا مناطق زمنية. */

export type Period = { from: string; to: string };
export type PeriodPreset = Period & { key: string; label: string };

const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export function periodPresets(today: string): PeriodPreset[] {
  const [y, m, d] = today.split("-").map(Number);
  const day = (year: number, month: number, date: number) => iso(Date.UTC(year, month - 1, date));
  return [
    { key: "today", label: "اليوم", from: today, to: today },
    { key: "week", label: "آخر 7 أيام", from: day(y, m, d - 6), to: today },
    { key: "month", label: "هذا الشهر", from: day(y, m, 1), to: today },
    { key: "lastMonth", label: "الشهر الماضي", from: day(y, m - 1, 1), to: day(y, m, 0) },
  ];
}

/** الجاهزة المطابقة للفترة المعروضة. أول الشهر تتطابق «اليوم» و«هذا الشهر»، فتُقدَّم «هذا الشهر» لأنها الافتراضية. */
export function activePreset(presets: PeriodPreset[], period: Period): string | undefined {
  const hits = presets.filter((p) => p.from === period.from && p.to === period.to);
  return (hits.find((p) => p.key === "month") ?? hits[0])?.key;
}

/** 2026-12-04 ← 4/12/2026 */
export function shortDate(value: string): string {
  const [y, m, d] = value.split("-").map(Number);
  return `${d}/${m}/${y}`;
}

/** 1 → «يوم واحد»، 5 → «5 أيام»، 54 → «54 يوماً» */
export function periodLength({ from, to }: Period): string {
  const days = Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1;
  if (days === 1) return "يوم واحد";
  if (days === 2) return "يومان";
  const tail = days % 100;
  return `${days} ${tail >= 3 && tail <= 10 ? "أيام" : tail >= 11 ? "يوماً" : "يوم"}`;
}

/** الفترة السابقة مباشرة وبنفس الطول — نفس حساب مقارنة صفحة الأرباح. */
export function previousPeriod({ from, to }: Period): Period {
  const DAY = 86_400_000;
  const prevTo = Date.parse(from) - DAY;
  return { from: iso(prevTo - (Date.parse(to) - Date.parse(from))), to: iso(prevTo) };
}
