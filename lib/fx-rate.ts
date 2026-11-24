import { fxPeriodIncludes } from "./fx-periods";

/**
 * سعر الدولار الفعلي = ما يكلّفه دولار واحد يُصرف بالبطاقة:
 * (سعر السوق + عمولة المنفذ لكل دولار) × (1 + عمولة شركة البطاقة).
 * مثال: (1520 + 1000/100) × 1.03 = 1575.9 د.ع.
 */
export type FxBreakdown = {
  /** سعر السوق: د.ع لكل 1$. */
  marketRate: number;
  /** عمولة المنفذ بالدينار… */
  topupFeeIqd: number;
  /** …على كل هذا المبلغ بالدولار (مثلاً 1000 د.ع لكل 100$). */
  topupPerUsd: number;
  /** عمولة شركة البطاقة ٪ (مثلاً 3 أو 2.75). */
  cardFeePct: number;
};

const finite = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : NaN);

export function validFxBreakdown(b: FxBreakdown): string | null {
  if (!(finite(b.marketRate) > 0)) return "أدخل سعر السوق";
  if (!(finite(b.topupFeeIqd) >= 0)) return "عمولة المنفذ غير صحيحة";
  if (!(finite(b.topupPerUsd) > 0)) return "أدخل المبلغ بالدولار الذي تُحسب عليه عمولة المنفذ";
  if (!(finite(b.cardFeePct) >= 0 && b.cardFeePct < 100)) return "نسبة البطاقة غير صحيحة";
  return null;
}

/** السعر الفعلي بأربع خانات عشرية (دقة جدول FxRate). */
export function effectiveFxRate(b: FxBreakdown): number {
  const perUsd = b.marketRate + b.topupFeeIqd / b.topupPerUsd;
  return Math.round(perUsd * (1 + b.cardFeePct / 100) * 10000) / 10000;
}

/* ── حفظ التفصيل داخل ملاحظة الفترة (بلا تغيير في قاعدة البيانات) ── */

const LINE = /^سوق (\d+(?:\.\d+)?) · منفذ (\d+(?:\.\d+)?) د\.ع لكل (\d+(?:\.\d+)?)\$ · بطاقة (\d+(?:\.\d+)?)%$/;

const n = (v: number) => String(Number(v.toFixed(4)));

export function formatFxNote(b: FxBreakdown, note?: string | null): string {
  const line = `سوق ${n(b.marketRate)} · منفذ ${n(b.topupFeeIqd)} د.ع لكل ${n(b.topupPerUsd)}$ · بطاقة ${n(b.cardFeePct)}%`;
  const extra = note?.trim();
  return extra ? `${line}\n${extra}` : line;
}

/** يقرأ التفصيل من الملاحظة إن وُجد؛ وإلا تبقى الملاحظة كما هي. */
export function parseFxNote(note: string | null | undefined): { breakdown: FxBreakdown | null; note: string | null } {
  if (!note) return { breakdown: null, note: null };
  const [first, ...rest] = note.split("\n");
  const m = LINE.exec(first.trim());
  if (!m) return { breakdown: null, note };
  return {
    breakdown: { marketRate: +m[1], topupFeeIqd: +m[2], topupPerUsd: +m[3], cardFeePct: +m[4] },
    note: rest.join("\n").trim() || null,
  };
}

/* ── تحديد سعر كل يوم: نفس القاعدة في المزامنة وإعادة التقييم ── */

export type FxPeriod = { id?: string; rate: number; fromDate: Date; toDate: Date | null };

/** الفترات مرتبة من الأحدث بدايةً؛ أول فترة تغطي اليوم هي سعره. */
export function resolveFxPeriod<T extends { fromDate: Date; toDate: Date | null }>(periods: T[], day: Date): T | undefined {
  return [...periods].sort((a, b) => b.fromDate.getTime() - a.fromDate.getTime()).find((p) => fxPeriodIncludes(p, day));
}

export type SpendRow = { id: string; date: Date; amount: number; fxRate: number | null };

/** ما يتغيّر في صفوف الصرف المستوردة لو طُبّقت هذه الفترات. */
export function planFxRevaluation(periods: FxPeriod[], rows: SpendRow[]) {
  const updates = new Map<number, string[]>();
  let changedRows = 0;
  let usd = 0;
  let diffIQD = 0;
  const uncovered: string[] = [];
  for (const row of rows) {
    const period = resolveFxPeriod(periods, row.date);
    if (!period) {
      uncovered.push(row.date.toISOString().slice(0, 10));
      continue;
    }
    if (row.fxRate !== null && Math.abs(row.fxRate - period.rate) < 0.00005) continue;
    updates.set(period.rate, [...(updates.get(period.rate) ?? []), row.id]);
    changedRows += 1;
    usd += row.amount;
    diffIQD += row.amount * (period.rate - (row.fxRate ?? 0));
  }
  return { updates, changedRows, usd, diffIQD, uncoveredDays: [...new Set(uncovered)].sort() };
}
