/**
 * متى يُسمح بتعديل دفعة خرجت منها قطع (consumed > 0):
 *  - الكلفة: لا — تغيّرها يغيّر أرباح طلبات سابقة.
 *  - الكمية: نعم بشرطين —
 *      1) ألا تقل عن القطع التي خرجت منها (وإلا تصبح الدفعة بالسالب).
 *      2) ألا تكون الدفعة قد نفدت (وإلا انتقلت طلبات لاحقة للدفعة التالية، وتغيير
 *         الكمية يغيّر أي دفعة تُنسب إليها تلك الطلبات وكلفتها).
 * دفعة لم يخرج منها شيء تُعدَّل بحرية. وحدة خالصة — انظر batch-edit.test.ts.
 */
export function batchEditProblem(p: {
  oldQty: number;
  newQty: number;
  oldCost: number;
  newCost: number;
  consumed: number;
}): string | null {
  if (p.consumed <= 0) return null;
  if (p.newCost !== p.oldCost)
    return `خرجت من هذه الدفعة ${p.consumed} قطعة، فلا يمكن تغيير كلفتها لأن ذلك يغيّر أرباح طلبات سابقة. أضف دفعة جديدة بالكلفة الجديدة.`;
  if (p.newQty === p.oldQty) return null;
  if (p.consumed >= p.oldQty)
    return `نفدت هذه الدفعة (خرج منها ${p.consumed} من ${p.oldQty})، وتغيير كميتها يغيّر كلفة طلبات سابقة. أضف دفعة جديدة بدلاً من ذلك.`;
  if (p.newQty < p.consumed)
    return `خرجت من هذه الدفعة ${p.consumed} قطعة، فلا يمكن أن تقل كميتها عن ${p.consumed}.`;
  return null;
}
