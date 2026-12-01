import { prisma } from "@/db/prisma";
import { EXCLUDE_INTERNAL_PRODUCTS } from "@/lib/constants/internal-products";
import { transitionOrder } from "@/lib/orders/status-service";
import { round2, wholesaleTotals } from "@/lib/wholesale";

/** بيانات بيع جملة بعد التحقق (انظر createSchema في wholesale.actions.ts). */
export type WholesaleSaleInput = {
  requestId: string; traderName: string; traderPhone: string; governorate: string;
  address: string; note: string;
  items: { productId: string; qty: number; unitPrice: number }[];
  discount: number; deliveryCost: number; paidNow: number;
};

/**
 * ينشئ بيع الجملة في معاملة واحدة: طلب ببنوده بالأسعار المُدخلة، بيانات التاجر،
 * دفعة أولى، ثم «مكتمل» فيُخصم المخزون من الدفعات الأقدم وتُكتب الكلفة الحقيقية.
 */
export async function createWholesaleSale(data: WholesaleSaleInput, userId: string | null) {
    const { itemsTotal, discount, total } = wholesaleTotals(data.items, data.discount);
    if (round2(data.paidNow) > total) throw new Error("المدفوع أكبر من إجمالي البيع");

    const orderId = await prisma.$transaction(async (tx) => {
      const products = await tx.product.findMany({
        where: { id: { in: data.items.map((i) => i.productId) }, ...EXCLUDE_INTERNAL_PRODUCTS },
        select: { id: true, name: true, slug: true, images: true, costPrice: true, isArchived: true },
      });
      const byId = new Map(products.map((p) => [p.id, p]));
      for (const item of data.items) {
        const p = byId.get(item.productId);
        if (!p || p.isArchived) throw new Error(p ? `المنتج لم يعد متاحاً: ${p.name}` : "أحد المنتجات لم يعد متاحاً");
      }
      const order = await tx.order.create({
        data: {
          fullName: data.traderName,
          phoneNumber: data.traderPhone,
          governorate: data.governorate,
          address: data.address || "تسليم مباشر للتاجر",
          notes: data.note || null,
          quantity: data.items.reduce((s, i) => s + i.qty, 0),
          totalPrice: total,
          shippingPrice: 0,
          // الخصم مسجّل حتى يطابق الإجمالي بنوده في فحص الأرباح.
          manualDiscount: discount,
          // كلفة التوصيل التي تدفعها أنت للتاجر — تُخصم من الربح.
          actualShippingCost: round2(data.deliveryCost),
          status: "home",
        },
      });
      await tx.orderItem.createMany({
        data: data.items.map((item) => {
          const p = byId.get(item.productId)!;
          return {
            orderId: order.id, productId: p.id, name: p.name, slug: p.slug, image: p.images[0] || "/placeholder.jpg",
            qty: item.qty, price: round2(item.unitPrice), lineTotal: round2(item.unitPrice * item.qty),
            costPrice: p.costPrice, shippingPrice: 0, offersSnapshot: null,
          };
        }),
      });
      await tx.wholesaleOrder.create({
        data: { orderId: order.id, requestId: data.requestId, traderName: data.traderName, traderPhone: data.traderPhone,
          note: data.note || null, createdBy: userId },
      });
      if (data.paidNow > 0)
        await tx.wholesalePayment.create({ data: { orderId: order.id, amount: round2(data.paidNow), note: "عند البيع", createdBy: userId } });
      // «مكتمل» = خرج من المخزن الآن: يُخصم من الدفعات الأقدم وتُكتب الكلفة الحقيقية.
      await transitionOrder(tx, order.id, "completed", "wholesale");
      return order.id;
    }, { timeout: 30_000 });

  return { orderId, itemsTotal, total };
}
