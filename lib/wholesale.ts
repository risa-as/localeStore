/**
 * حسابات بيع الجملة — وحدة خالصة (انظر wholesale.test.ts). كل المبالغ بوحدة «الألف د.ع»
 * كبقية المتجر، وتُقرَّب لمنزلتين حتى لا يتراكم خطأ الكسور.
 */

export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export type WholesaleLine = { productId: string; qty: number; unitPrice: number };

/** مجموع الأصناف، والإجمالي بعد الخصم (لا يقل عن صفر). */
export function wholesaleTotals(lines: WholesaleLine[], discount = 0) {
  const itemsTotal = round2(lines.reduce((sum, l) => sum + round2(l.unitPrice * l.qty), 0));
  const safeDiscount = Math.min(Math.max(0, round2(discount)), itemsTotal);
  return { itemsTotal, discount: safeDiscount, total: round2(itemsTotal - safeDiscount) };
}

/** المدفوع والمتبقي وحالة الدفع لبيع جملة. */
export function paymentState(total: number, payments: { amount: unknown }[]) {
  const paid = round2(payments.reduce((sum, p) => sum + Number(p.amount), 0));
  const remaining = round2(Math.max(0, total - paid));
  const status: "paid" | "partial" | "unpaid" = remaining <= 0 ? "paid" : paid > 0 ? "partial" : "unpaid";
  return { paid, remaining, status };
}

/** سبب رفض دفعة جديدة، أو null إن كانت صالحة. */
export function paymentProblem(total: number, paidSoFar: number, amount: number): string | null {
  if (!(amount > 0)) return "أدخل مبلغاً أكبر من صفر";
  const remaining = round2(total - paidSoFar);
  if (remaining <= 0) return "هذا البيع مدفوع بالكامل";
  if (round2(amount) > remaining) return `المبلغ أكبر من المتبقي (${remaining})`;
  return null;
}

/**
 * ربح بيع الجملة: الإجمالي بعد الخصم − كلفة البضاعة الفعلية (من الدفعات) − كلفة
 * التوصيل التي تدفعها أنت. لا مصاريف إعلانات على الجملة.
 */
export function wholesaleProfit(total: number, goodsCost: number, deliveryCost: number) {
  const profit = round2(total - goodsCost - deliveryCost);
  return { profit, margin: total > 0 ? round2((profit / total) * 100) : 0 };
}
