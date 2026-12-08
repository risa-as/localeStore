/**
 * كلفة الإضافة بعد توريد جديد: متوسط مرجّح بين المتبقي (بكلفته الحالية) والكمية
 * الجديدة (بكلفتها). المتبقي السالب (بِيع أكثر مما ورد) يُعدّ صفراً — تلك القطع
 * حُسبت كلفتها في طلباتها بالفعل. تُقرَّب لمنزلتين (وحدة «الألف د.ع»).
 */
export function restockedAddonCost(remaining: number, currentCost: number, qty: number, unitCost: number) {
  const onHand = Math.max(0, remaining);
  if (onHand + qty <= 0) return Math.round(unitCost * 100) / 100;
  const avg = (onHand * currentCost + qty * unitCost) / (onHand + qty);
  return Math.round((avg + Number.EPSILON) * 100) / 100;
}
