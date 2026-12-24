"use server";

import { revalidatePath, revalidateTag } from "next/cache";
import { z } from "zod";
import { prisma } from "@/db/prisma";
import { requireStaff } from "@/lib/authorization";
import { getAddonRemaining, restockedAddonCost } from "@/lib/addons";
import { formatError } from "@/lib/utils";

const restockSchema = z.object({
  addonId: z.string().uuid(),
  qty: z.coerce.number().int("الكمية عدد صحيح").min(1, "أدخل كمية أكبر من صفر").max(100000),
  unitCost: z.coerce.number().min(0, "الكلفة لا تكون سالبة"),
  /** سعر بيع جديد للزبون — يُترك فارغاً لإبقاء الحالي. */
  price: z.coerce.number().min(0, "السعر لا يكون سالباً").optional(),
});

/**
 * توريد إضافة فقط (بلا تعديل المنتج): يزيد المخزون المستلَم بالكمية الجديدة،
 * ويجعل الكلفة متوسطاً مرجّحاً بين المتبقي والكمية الجديدة، ويغيّر سعر البيع إن طُلب.
 * الطلبات السابقة لا تتأثر — كل طلب يحمل لقطة كلفته وسعره وقت إنشائه.
 */
export async function restockAddon(input: z.input<typeof restockSchema>) {
  await requireStaff();
  try {
    const { addonId, qty, unitCost, price } = restockSchema.parse(input);
    const result = await prisma.$transaction(async (tx) => {
      const addon = await tx.productAddon.findUnique({
        where: { id: addonId },
        select: { id: true, stock: true, costPrice: true, price: true },
      });
      if (!addon) throw new Error("الإضافة غير موجودة؛ حدّث الصفحة");
      const remaining = (await getAddonRemaining([addon], tx)).get(addon.id) ?? addon.stock;
      const costPrice = restockedAddonCost(remaining, Number(addon.costPrice), qty, unitCost);
      await tx.productAddon.update({
        where: { id: addon.id },
        data: { stock: { increment: qty }, costPrice, ...(price !== undefined ? { price } : {}) },
      });
      return { remaining: remaining + qty, costPrice, price: price ?? Number(addon.price) };
    });

    revalidatePath("/admin/products");
    revalidatePath("/admin/batches");
    revalidatePath("/admin/profit");
    revalidateTag("products", {});
    return { success: true as const, ...result };
  } catch (error) {
    // أخطاء التحقق تُرجع formError فارغاً — نعرض أول رسالة عربية منها بدلاً منه.
    if (error instanceof z.ZodError) return { success: false as const, message: error.issues[0]?.message ?? "بيانات غير صالحة" };
    return { success: false as const, message: formatError(error).formError };
  }
}
