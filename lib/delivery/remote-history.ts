/**
 * حساب شركة التوصيل قد يحمل تاريخاً أقدم من بدء استخدام النظام (طلبات أُدخلت يدوياً
 * أو من منصة سابقة). تلك الطلبات ليست «مفقودة من نظامنا» — لم تكن لتوجد فيه أصلاً.
 * نعتبر «ضمن فترة النظام» كل طلب أُنشئ لدى الشركة بعد أول طلب أرسلناه ناقص يوم هامشاً.
 */
export const HISTORY_MARGIN_MS = 24 * 60 * 60 * 1000;

/** تاريخ مدن «YYYY-MM-DD HH:mm:ss» بتوقيت بغداد (+03:00) → Date، أو null. */
export function parseBaghdadDateTime(raw: unknown): Date | null {
  if (typeof raw !== "string") return null;
  const m = raw.trim().match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}(?::\d{2})?)/);
  if (!m) return null;
  const d = new Date(`${m[1]}T${m[2].length === 5 ? `${m[2]}:00` : m[2]}+03:00`);
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * يقسم طلبات الشركة إلى ما يقع ضمن فترة النظام وما هو تاريخ أقدم منها.
 * طلب بلا تاريخ يُعدّ ضمن الفترة (لا نخفي ما لا نعرف عمره).
 */
export function splitRemoteByStart<T extends { createdAt?: Date | null }>(
  remote: T[],
  firstLocalSend: Date | null,
): { inScope: T[]; olderHistory: number } {
  if (!firstLocalSend) return { inScope: remote, olderHistory: 0 };
  const cutoff = firstLocalSend.getTime() - HISTORY_MARGIN_MS;
  const inScope = remote.filter((o) => !o.createdAt || o.createdAt.getTime() >= cutoff);
  return { inScope, olderHistory: remote.length - inScope.length };
}
