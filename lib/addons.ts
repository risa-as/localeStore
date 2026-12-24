import { prisma } from "@/db/prisma";
import { STOCK_CONSUMED_STATUSES } from "@/lib/constants/order-statuses";
import type { z } from "zod";
import type { productAddonSchema } from "@/lib/validators";

/**
 * «الإضافات» — عناصر اختيارية يشتريها الزبون مع المنتج بعدد يختاره.
 *
 * - الأسعار بوحدة «الألف د.ع» كبقية المتجر.
 * - في الطلب تُحفظ كلقطة (OrderItemAddon) ضمن بند المنتج: إيرادها يدخل في
 *   totalPrice، وكلفتها تُضاف إلى كلفة البند في صفحة الأرباح.
 * - المخزون: ProductAddon.stock = مجموع المستلَم؛ المتبقي = stock − ما خرج في
 *   طلبات STOCK_CONSUMED_STATUSES (نفس منطق المنتجات — الإرجاع المستلَم يعيده تلقائياً).
 *   النفاد لا يمنع الطلب؛ يُشار إليه في لوحة الإدارة فقط.
 */

type Tx = Omit<typeof prisma, "$connect" | "$disconnect" | "$on" | "$transaction" | "$use" | "$extends">;
export type AddonInput = z.output<typeof productAddonSchema>;

/** مزامنة إضافات منتج مع ما في النموذج: تحديث الموجود، إنشاء الجديد، حذف المُزال. */
export async function syncProductAddons(tx: Tx, productId: string, addons: AddonInput[]) {
  const existing = await tx.productAddon.findMany({ where: { productId }, select: { id: true } });
  const ownIds = new Set(existing.map((a) => a.id));
  const keep = new Set(addons.map((a) => a.id).filter((id): id is string => !!id && ownIds.has(id)));
  const removed = [...ownIds].filter((id) => !keep.has(id));
  // الطلبات السابقة تحتفظ بلقطة الاسم والسعر والكلفة (addonId يصبح null).
  if (removed.length) await tx.productAddon.deleteMany({ where: { id: { in: removed } } });
  for (const [sortOrder, a] of addons.entries()) {
    const data = {
      name: a.name,
      description: a.description ?? "",
      price: a.price,
      costPrice: a.costPrice,
      stock: a.stock,
      isActive: a.isActive ?? true,
      sortOrder,
    };
    if (a.id && keep.has(a.id)) await tx.productAddon.update({ where: { id: a.id }, data });
    else await tx.productAddon.create({ data: { ...data, productId } });
  }
}

/** المتبقي لكل إضافة: stock − ما خرج في الطلبات المستهلكة للمخزون. */
export async function getAddonRemaining(
  addons: { id: string; stock: number }[],
  db: Tx | typeof prisma = prisma,
): Promise<Map<string, number>> {
  if (!addons.length) return new Map();
  const used = await db.orderItemAddon.findMany({
    where: {
      addonId: { in: addons.map((a) => a.id) },
      orderItem: { order: { status: { in: STOCK_CONSUMED_STATUSES } } },
    },
    select: { addonId: true, qty: true },
  });
  const usedBy = new Map<string, number>();
  for (const u of used) if (u.addonId) usedBy.set(u.addonId, (usedBy.get(u.addonId) ?? 0) + u.qty);
  return new Map(addons.map((a) => [a.id, a.stock - (usedBy.get(a.id) ?? 0)]));
}

/** مجموع إيراد وكلفة إضافات (سعر × عدد) — بوحدة الألف د.ع. */
export function addonsTotals(list: { price: unknown; costPrice: unknown; qty: number }[]) {
  let revenue = 0;
  let cost = 0;
  for (const a of list) {
    revenue += Number(a.price) * a.qty;
    cost += Number(a.costPrice) * a.qty;
  }
  return { revenue, cost };
}

/**
 * يحوّل اختيار الزبون (addonId + عدد) إلى صفوف OrderItemAddon بلقطة من الإضافة
 * الحالية. يرفض إضافة لا تخص المنتج أو أُوقفت. النفاد لا يمنع.
 */
export async function resolveAddonSelection(
  tx: Tx,
  productId: string,
  selection: { addonId: string; qty: number }[] | undefined,
) {
  if (!selection?.length) return [];
  const rows = await tx.productAddon.findMany({
    where: { id: { in: selection.map((s) => s.addonId) }, productId },
  });
  const byId = new Map(rows.map((r) => [r.id, r]));
  return selection.map((s) => {
    const addon = byId.get(s.addonId);
    if (!addon || !addon.isActive) throw new Error("إحدى الإضافات المختارة لم تعد متاحة؛ حدّث الصفحة وأعد الاختيار");
    return { addonId: addon.id, name: addon.name, price: addon.price, costPrice: addon.costPrice, qty: s.qty };
  });
}

/** الإضافات المفعّلة لمنتجات مع المتبقي — لمنتقيات لوحة الإدارة. */
export async function loadAddonOptions(productIds: string[]) {
  const out = new Map<string, { id: string; name: string; price: number; remaining: number }[]>();
  if (!productIds.length) return out;
  const addons = await prisma.productAddon.findMany({
    where: { productId: { in: productIds }, isActive: true },
    orderBy: { sortOrder: "asc" },
    select: { id: true, productId: true, name: true, price: true, stock: true },
  });
  const remaining = await getAddonRemaining(addons);
  for (const a of addons) {
    const list = out.get(a.productId) ?? [];
    list.push({ id: a.id, name: a.name, price: Number(a.price), remaining: remaining.get(a.id) ?? a.stock });
    out.set(a.productId, list);
  }
  return out;
}

/**
 * تعديل الموظف لإضافات طلب محفوظ: تغيير العدد (صفر = حذف) وإلحاق إضافات جديدة
 * بلقطة سعرها وكلفتها الحاليين. الموجودة تحتفظ بسعرها وكلفتها وقت الطلب.
 */
export async function applyOrderAddonEdits(
  tx: Tx,
  orderId: string,
  updates: { id: string; qty: number }[] = [],
  adds: { productId: string; addonId: string; qty: number }[] = [],
) {
  if (!updates.length && !adds.length) return false;
  const rows = new Map((await tx.orderItemAddon.findMany({ where: { orderId }, select: { id: true, productId: true, addonId: true } })).map((r) => [r.id, r]));
  for (const { id, qty } of updates) {
    if (!rows.has(id)) throw new Error("تغيّرت إضافات الطلب. أعد فتحه قبل حفظ التعديل.");
    if (qty === 0) {
      await tx.orderItemAddon.delete({ where: { id } });
      rows.delete(id);
    } else await tx.orderItemAddon.update({ where: { id }, data: { qty } });
  }
  const taken = new Set([...rows.values()].map((r) => `${r.productId}:${r.addonId}`));
  for (const { productId, addonId, qty } of adds) {
    const key = `${productId}:${addonId}`;
    if (taken.has(key)) throw new Error("إحدى الإضافات موجودة في الطلب بالفعل. أعد فتحه لتعديل عددها.");
    taken.add(key);
    const [row] = await resolveAddonSelection(tx, productId, [{ addonId, qty }]);
    await tx.orderItemAddon.create({ data: { ...row, orderId, productId } });
  }
  return true;
}

/** كل الإضافات مع المتبقي والكلفة — لقسم الإضافات في صفحة الدفعات. */
export async function getAddonInventory() {
  const addons = await prisma.productAddon.findMany({
    orderBy: [{ product: { name: "asc" } }, { sortOrder: "asc" }],
    select: { id: true, name: true, price: true, costPrice: true, stock: true, isActive: true, product: { select: { name: true } } },
  });
  const remaining = await getAddonRemaining(addons);
  return addons.map((a) => ({
    id: a.id, name: a.name, productName: a.product.name, isActive: a.isActive,
    price: Number(a.price), costPrice: Number(a.costPrice), remaining: remaining.get(a.id) ?? a.stock,
  }));
}

/** مجموع إضافات طلب محفوظ (للإجمالي عند إعادة الحساب). */
export async function orderAddonsRevenue(tx: Tx, orderId: string): Promise<number> {
  const rows = await tx.orderItemAddon.findMany({ where: { orderId }, select: { price: true, costPrice: true, qty: true } });
  return addonsTotals(rows).revenue;
}

/**
 * يضيف لكل إضافة في طلبات معروضة علامة soldOut (المتبقي ≤ 0) — لإشارة «نفدت»
 * في لوحة الطلبات حتى يجهّزها الموظف قبل التوصيل. لا يمنع شيئاً.
 */
export async function markAddonStock<
  T extends { orderitems: { addons: { addonId: string | null }[] }[] },
>(orders: T[]) {
  const ids = [...new Set(orders.flatMap((o) => o.orderitems.flatMap((i) => i.addons.map((a) => a.addonId))))].filter(
    (id): id is string => !!id,
  );
  if (!ids.length) return orders;
  const addons = await prisma.productAddon.findMany({ where: { id: { in: ids } }, select: { id: true, stock: true } });
  const remaining = await getAddonRemaining(addons);
  return orders.map((o) => ({
    ...o,
    orderitems: o.orderitems.map((i) => ({
      ...i,
      addons: i.addons.map((a) => ({ ...a, soldOut: !!a.addonId && (remaining.get(a.addonId) ?? 1) <= 0 })),
    })),
  }));
}


export { restockedAddonCost } from "./addon-cost";
