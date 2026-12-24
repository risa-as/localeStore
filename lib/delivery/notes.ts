/**
 * ملاحظات الطلب المُرسلة لشركة التوصيل (مدن…): ملاحظة الطلب كما كتبها الموظف،
 * ثم اللون، ثم الإضافات وعددها — حتى يعرف المندوب والمخزن محتوى الطلب كاملاً.
 * مثال: «اتصل قبل الوصول | اللون: أسود | الإضافات: كيس شناطات ×2، قفازات ×1»
 * وحدة خالصة — انظر notes.test.ts.
 */
export function buildDeliveryNotes(
  notes: string | null | undefined,
  items: { qty?: number; selectedColor?: string | null; addons?: { name: string; qty: number }[] | null }[] | null | undefined,
): string | undefined {
  const baseNotes = notes?.trim() ?? "";

  const colors = (items ?? []).filter((i) => i.qty !== 0).map((i) => i.selectedColor?.trim()).filter((c): c is string => !!c);
  const colorNote = colors.length ? `اللون: ${[...new Set(colors)].join(" / ")}` : "";

  // كل البنود بكمية صفر: ننبّه بوضوح حتى لا يُجهَّز المنتج نفسه بالخطأ.
  const addonsOnly = !!items?.length && items.every((i) => i.qty === 0);

  // نفس الإضافة في أكثر من بند (أو صفّين) تُجمع في رقم واحد.
  const addonQty = new Map<string, number>();
  for (const item of items ?? [])
    for (const a of item.addons ?? []) {
      const name = a.name.trim();
      if (name && a.qty > 0) addonQty.set(name, (addonQty.get(name) ?? 0) + a.qty);
    }
  const addonNote = addonQty.size
    ? `${addonsOnly ? "إضافات فقط بدون المنتج" : "الإضافات"}: ${[...addonQty].map(([name, qty]) => `${name} ×${qty}`).join("، ")}`
    : "";

  return [baseNotes, colorNote, addonNote].filter(Boolean).join(" | ") || undefined;
}
