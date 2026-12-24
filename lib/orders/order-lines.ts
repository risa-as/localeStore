/**
 * بند «إضافات فقط»: المنتج موجود في الطلب بكمية صفر لأن الزبون يريد إضافاته وحدها.
 * الكمية صفر تعني أن المنتج لا يُشحن ولا يُحاسَب ولا يُخصم من المخزون.
 * وحدة خالصة — انظر order-lines.test.ts.
 */
type Line = { name: string; qty: number; addons?: { name: string; qty: number }[] | null };

export const isAddonsOnly = (item: { qty: number }) => item.qty === 0;

/** ما يوجد فعلاً في الطرد: بند «إضافات فقط» يظهر بإضافاته لا باسم المنتج. */
export function orderLines(items: Line[]): { name: string; qty: number }[] {
  return items.flatMap((item) =>
    isAddonsOnly(item) ? (item.addons ?? []).map((a) => ({ name: a.name, qty: a.qty })) : [{ name: item.name, qty: item.qty }],
  );
}

/** «كابسة × 1 + باكيت × 2» — للرسائل والسجلات. */
export const orderLinesText = (items: Line[]) => orderLines(items).map((l) => `${l.name} × ${l.qty}`).join(" + ");

/** عدد القطع: قطع المنتجات، أو عدد الإضافات إن لم يكن في الطلب أي منتج. */
export function orderPieces(items: Line[]): number {
  const units = items.reduce((sum, i) => sum + i.qty, 0);
  return units || orderLines(items).reduce((sum, l) => sum + l.qty, 0);
}
