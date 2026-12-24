import { z } from "zod";
import { insertOrderSchema } from "@/lib/validators";

export const MAX_QUICK_ORDER_PRODUCTS = 20;
export const quickOrderCustomerSchema = insertOrderSchema.omit({ quantity: true, selectedColor: true });
export const quickOrderLinesSchema = z.array(z.object({
  productId: z.string().uuid().transform(id => id.toLowerCase()),
  // صفر = «إضافات فقط» (للموظفين؛ صفحة الهبوط تتحقق من كمية موجبة قبل الوصول هنا).
  quantity: z.union([z.literal(0), insertOrderSchema.shape.quantity]),
  selectedColor: insertOrderSchema.shape.selectedColor,
  // الإضافات التي اختارها الزبون لهذا المنتج وعدد كل منها.
  addons: z.array(z.object({
    addonId: z.string().uuid().transform(id => id.toLowerCase()),
    qty: z.number().int().min(1).max(99),
  })).max(20)
    .refine(list => new Set(list.map(a => a.addonId)).size === list.length, "الإضافة مكررة")
    .optional(),
})).min(1, "أضف منتجاً واحداً على الأقل")
  .refine(items => items.every(item => item.quantity > 0 || !!item.addons?.length), "اختر إضافة واحدة على الأقل لطلب «إضافات فقط»")
  .max(MAX_QUICK_ORDER_PRODUCTS, `الحد الأقصى ${MAX_QUICK_ORDER_PRODUCTS} منتجاً في المسودة`)
  .refine(items => new Set(items.map(item => item.productId)).size === items.length, "المنتج مكرر؛ عدّل كميته في المسودة")
  .refine(items => items.reduce((sum, item) => sum + item.quantity, 0) <= 2147483647, "إجمالي الكمية أكبر من الحد المسموح");

export type QuickOrderCustomer = z.input<typeof quickOrderCustomerSchema>;
export type QuickOrderLine = z.input<typeof quickOrderLinesSchema>[number];
