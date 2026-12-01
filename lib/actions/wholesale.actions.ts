"use server";

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { prisma } from "@/db/prisma";
import { requireAdministrator } from "@/lib/authorization";
import { insertOrderSchema } from "@/lib/validators";
import { iraqGovernorates } from "@/lib/constants";
import { EXCLUDE_INTERNAL_PRODUCTS } from "@/lib/constants/internal-products";
import { getAvailableStocks } from "@/lib/inventory";
import { buildFefoContexts } from "@/lib/fefo-cogs";
import { createWholesaleSale } from "@/lib/orders/wholesale-sale";
import { paymentProblem, paymentState, round2, wholesaleProfit } from "@/lib/wholesale";

/**
 * بيع الجملة للتجار. كل بيع طلب حقيقي في Order يُسجَّل «مكتمل» فوراً، فيُخصم
 * المخزون من الدفعات (الأقدم أولاً) وتُكتب كلفته الحقيقية — بلا مدن ولا واتساب
 * ولا أحداث Meta. بيانات التاجر والدفعات في WholesaleOrder/WholesalePayment.
 */

type Result<T> = { ok: true; data: T } | { ok: false; message: string };
async function attempt<T>(f: () => Promise<T>): Promise<Result<T>> {
  try {
    return { ok: true, data: await f() };
  } catch (e) {
    if (e instanceof z.ZodError) return { ok: false, message: e.issues[0]?.message || "تحقق من البيانات" };
    const message = e instanceof Error && /\p{Script=Arabic}/u.test(e.message) ? e.message : "تعذّر تنفيذ العملية";
    if (message === "تعذّر تنفيذ العملية") console.error("[wholesale]", e);
    return { ok: false, message };
  }
}

const money = z.number().finite().min(0).max(100_000_000);
const revalidate = () => {
  for (const p of ["/admin/wholesale", "/admin/profit", "/admin/products", "/admin/batches"]) revalidatePath(`/[locale]${p}`, "page");
};

export type WholesaleProductOption = {
  id: string; name: string; image: string | null;
  retailPrice: number; wholesalePrice: number | null;
  available: number; nextCost: number;
};

/** المنتجات للنموذج: سعر المفرد والجملة، والمتوفر، وكلفة الدفعة التالية (للتنبيه من البيع تحت الكلفة). */
export async function getWholesaleProducts() {
  return attempt(async (): Promise<WholesaleProductOption[]> => {
    await requireAdministrator();
    const products = await prisma.product.findMany({
      where: { ...EXCLUDE_INTERNAL_PRODUCTS, isArchived: false },
      select: { id: true, name: true, images: true, price: true, costPrice: true, stock: true, wholesalePrice: { select: { price: true } } },
      orderBy: { name: "asc" },
    });
    const [available, contexts] = await Promise.all([getAvailableStocks(products), buildFefoContexts(products.map((p) => p.id))]);
    return products.map((p) => {
      const ctx = contexts.get(p.id);
      // أقدم دفعة بقي فيها شيء = الكلفة التي ستُسجَّل للقطع القادمة (تقريباً).
      const next = ctx?.batches
        .slice()
        .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
        .find((b) => (ctx.batchRemaining.get(b.id) ?? b.quantity) > 0);
      return {
        id: p.id, name: p.name, image: p.images[0] ?? null,
        retailPrice: Number(p.price),
        wholesalePrice: p.wholesalePrice ? Number(p.wholesalePrice.price) : null,
        available: available.get(p.id) ?? 0,
        nextCost: next ? next.costPrice : Number(p.costPrice),
      };
    });
  });
}

/** آخر سعر دفعه هذا التاجر لكل منتج — يُقترح بدل سعر الجملة العام. */
export async function getTraderLastPrices(phone: string) {
  return attempt(async () => {
    await requireAdministrator();
    const traderPhone = insertOrderSchema.shape.phoneNumber.parse(phone);
    const items = await prisma.orderItem.findMany({
      where: { order: { wholesale: { traderPhone } } },
      select: { productId: true, price: true, order: { select: { createdAt: true } } },
      orderBy: { order: { createdAt: "desc" } },
      take: 500,
    });
    const last: Record<string, number> = {};
    for (const it of items) if (!(it.productId in last)) last[it.productId] = Number(it.price);
    const trader = await prisma.wholesaleOrder.findFirst({ where: { traderPhone }, orderBy: { createdAt: "desc" }, select: { traderName: true } });
    return { prices: last, traderName: trader?.traderName ?? null };
  });
}

const createSchema = z.object({
  requestId: z.string().uuid(),
  traderName: z.string().trim().min(2, "اكتب اسم التاجر").max(100),
  traderPhone: insertOrderSchema.shape.phoneNumber,
  governorate: z.string().refine((g) => iraqGovernorates.includes(g), "اختر المحافظة"),
  address: z.string().trim().max(500).optional().default(""),
  note: z.string().trim().max(1000).optional().default(""),
  items: z.array(z.object({
    productId: z.string().uuid(),
    qty: z.number().int().min(1, "الكمية قطعة واحدة على الأقل").max(1_000_000),
    unitPrice: money,
  })).min(1, "أضف منتجاً واحداً على الأقل").max(50)
    .refine((items) => new Set(items.map((i) => i.productId)).size === items.length, "المنتج مكرر؛ عدّل كميته"),
  discount: money.optional().default(0),
  deliveryCost: money.optional().default(0),
  paidNow: money.optional().default(0),
});

/** تسجيل بيع جملة: طلب «مكتمل» + بيانات التاجر + دفعة أولى (إن وُجدت). */
export async function createWholesaleOrder(input: z.input<typeof createSchema>) {
  return attempt(async () => {
    const session = await requireAdministrator();
    const data = createSchema.parse(input);
    // إعادة إرسال نفس المسودة (نقرة مزدوجة/انقطاع) لا تُنشئ بيعاً ثانياً.
    const existing = await prisma.wholesaleOrder.findUnique({ where: { requestId: data.requestId }, select: { orderId: true } });
    if (existing) return { orderId: existing.orderId, replay: true };

    let created;
    try {
      created = await createWholesaleSale(data, session.user.id);
    } catch (e) {
      // نقرتان في نفس اللحظة: الثانية تصطدم بالفهرس الفريد لـ requestId — البيع محفوظ.
      if ((e as { code?: string })?.code === "P2002") {
        const saved = await prisma.wholesaleOrder.findUnique({ where: { requestId: data.requestId }, select: { orderId: true } });
        if (saved) return { orderId: saved.orderId, replay: true };
      }
      throw e;
    }
    const { orderId, itemsTotal, total } = created;
    revalidate();
    return { orderId, replay: false, itemsTotal, total };
  });
}

export type WholesaleRow = {
  orderId: string; createdAt: string; traderName: string; traderPhone: string; note: string | null;
  items: { name: string; qty: number; unitPrice: number }[];
  total: number; discount: number; deliveryCost: number; goodsCost: number; profit: number; margin: number;
  paid: number; remaining: number; status: "paid" | "partial" | "unpaid";
  payments: { id: string; amount: number; paidAt: string; note: string | null }[];
};

/** مبيعات الجملة في الفترة (أو كلها) مع الكلفة الفعلية والربح والمدفوع والمتبقي. */
export async function getWholesaleOrders(input?: { from?: string; to?: string; phone?: string }) {
  return attempt(async () => {
    await requireAdministrator();
    const day = (d: string, end: boolean) => {
      const [y, m, dd] = d.split("-").map(Number);
      return end ? new Date(Date.UTC(y, m - 1, dd, 20, 59, 59, 999)) : new Date(Date.UTC(y, m - 1, dd - 1, 21));
    };
    const rows = await prisma.wholesaleOrder.findMany({
      where: {
        ...(input?.phone ? { traderPhone: input.phone } : {}),
        ...(input?.from || input?.to
          ? { createdAt: { ...(input?.from ? { gte: day(input.from, false) } : {}), ...(input?.to ? { lte: day(input.to, true) } : {}) } }
          : {}),
      },
      orderBy: { createdAt: "desc" },
      take: 500,
      include: {
        payments: { orderBy: { paidAt: "asc" } },
        order: { select: { totalPrice: true, manualDiscount: true, actualShippingCost: true, status: true,
          orderitems: { select: { name: true, qty: true, price: true, costTotal: true, costPrice: true } } } },
      },
    });
    const out: WholesaleRow[] = rows.map((w) => {
      const total = Number(w.order.totalPrice);
      const goodsCost = round2(w.order.orderitems.reduce((s, i) => s + Number(i.costTotal ?? Number(i.costPrice) * i.qty), 0));
      const deliveryCost = Number(w.order.actualShippingCost);
      const pay = paymentState(total, w.payments);
      return {
        orderId: w.orderId, createdAt: w.createdAt.toISOString(), traderName: w.traderName, traderPhone: w.traderPhone, note: w.note,
        items: w.order.orderitems.map((i) => ({ name: i.name, qty: i.qty, unitPrice: Number(i.price) })),
        total, discount: Number(w.order.manualDiscount), deliveryCost, goodsCost,
        ...wholesaleProfit(total, goodsCost, deliveryCost), ...pay,
        payments: w.payments.map((p) => ({ id: p.id, amount: Number(p.amount), paidAt: p.paidAt.toISOString(), note: p.note })),
      };
    });
    const sum = (f: (r: WholesaleRow) => number) => round2(out.reduce((s, r) => s + f(r), 0));
    return {
      rows: out,
      totals: { sales: sum((r) => r.total), goodsCost: sum((r) => r.goodsCost), deliveryCost: sum((r) => r.deliveryCost),
        profit: sum((r) => r.profit), paid: sum((r) => r.paid), remaining: sum((r) => r.remaining), count: out.length },
    };
  });
}

/** تسجيل دفعة من التاجر — لا تتجاوز المتبقي. */
export async function addWholesalePayment(input: { orderId: string; amount: number; note?: string }) {
  return attempt(async () => {
    const session = await requireAdministrator();
    const { orderId, amount, note } = z.object({ orderId: z.string().uuid(), amount: money, note: z.string().trim().max(300).optional() }).parse(input);
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "orderId" FROM "WholesaleOrder" WHERE "orderId" = ${orderId}::uuid FOR UPDATE`;
      const w = await tx.wholesaleOrder.findUnique({ where: { orderId }, include: { payments: true, order: { select: { totalPrice: true } } } });
      if (!w) throw new Error("بيع الجملة غير موجود");
      const total = Number(w.order.totalPrice);
      const problem = paymentProblem(total, paymentState(total, w.payments).paid, amount);
      if (problem) throw new Error(problem);
      await tx.wholesalePayment.create({ data: { orderId, amount: round2(amount), note: note || null, createdBy: session.user.id } });
    });
    revalidate();
    return true;
  });
}

export async function deleteWholesalePayment(paymentId: string) {
  return attempt(async () => {
    await requireAdministrator();
    await prisma.wholesalePayment.delete({ where: { id: z.string().uuid().parse(paymentId) } });
    revalidate();
    return true;
  });
}

/**
 * حذف بيع جملة سُجّل خطأً: تُحذف حركات المخزون (فتعود القطع) ثم الطلب ببنوده
 * ودفعاته. لا يمكن التراجع عنه.
 */
export async function deleteWholesaleOrder(orderId: string) {
  return attempt(async () => {
    await requireAdministrator();
    const id = z.string().uuid().parse(orderId);
    await prisma.$transaction(async (tx) => {
      const w = await tx.wholesaleOrder.findUnique({ where: { orderId: id }, select: { orderId: true } });
      if (!w) throw new Error("بيع الجملة غير موجود");
      await tx.inventoryAllocation.deleteMany({ where: { orderId: id } });
      await tx.orderStatusEvent.deleteMany({ where: { orderId: id } });
      await tx.messageOutbox.deleteMany({ where: { orderId: id } });
      await tx.storeEvent.deleteMany({ where: { orderId: id } });
      await tx.order.delete({ where: { id } });
    });
    revalidate();
    return true;
  });
}

/** سعر الجملة الافتراضي لمنتج (null يحذفه). */
export async function setProductWholesalePrice(productId: string, price: number | null) {
  return attempt(async () => {
    await requireAdministrator();
    const id = z.string().uuid().parse(productId);
    if (price === null) await prisma.productWholesalePrice.deleteMany({ where: { productId: id } });
    else {
      const value = round2(money.parse(price));
      await prisma.productWholesalePrice.upsert({ where: { productId: id }, create: { productId: id, price: value }, update: { price: value } });
    }
    revalidatePath("/[locale]/admin/wholesale", "page");
    return true;
  });
}
