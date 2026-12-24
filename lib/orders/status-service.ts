import { prisma } from "@/db/prisma";
import { REVENUE_STATUSES } from "@/lib/constants/order-statuses";
import { reserveOrderStock } from "./reservations";
import { orderLinesText } from "./order-lines";
import { RETURN_INQUIRY_STATUSES } from "./return-inquiry";

const dispatched = ["pending", "failed", "rescheduled", "returned", ...REVENUE_STATUSES];
const allowed = ["home", "waiting", "unavailable", "banned", "delete", "returnReceived", ...dispatched];

/** Run inside the transaction that saves the order. Costs are written once per dispatch. */
type OrderTransaction = Omit<typeof prisma, "$connect" | "$disconnect" | "$on" | "$transaction" | "$use" | "$extends">;
type DispatchItem = { productId: string; qty: number; name: string; costPrice: unknown };

/**
 * Take the items' units from the oldest batches first (FEFO) and record their cost.
 * A short product never blocks dispatch: the shortfall gets a batch-less allocation
 * at the item's cost, and the admin orders page flags it.
 */
async function allocateItems(tx: OrderTransaction, orderId: string, items: DispatchItem[], now: Date) {
  for (const item of [...items].sort((a, b) => a.productId.localeCompare(b.productId))) {
    await tx.$queryRaw`SELECT id FROM "Product" WHERE id = ${item.productId}::uuid FOR UPDATE`;
    if (item.qty < 0) throw new Error(`كمية غير صالحة: ${item.name}`);
    // «إضافات فقط»: المنتج لا يغادر المخزن وكلفته صفر (كلفة الإضافات لقطة مستقلة).
    if (item.qty === 0) {
      await tx.orderItem.update({ where: { orderId_productId: { orderId, productId: item.productId } }, data: { costTotal: 0, costSource: "dispatch" } });
      continue;
    }
    const batches = await tx.productBatch.findMany({ where: { productId: item.productId, createdAt: { lte: now } }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
    const allocations = await tx.inventoryAllocation.findMany({ where: { productId: item.productId, returnedAt: null } });
    const consumed = new Map<string, number>();
    for (const allocation of allocations) if (allocation.batchId) consumed.set(allocation.batchId, (consumed.get(allocation.batchId) ?? 0) + allocation.quantity);
    let need = item.qty;
    let cost = 0;
    for (const batch of batches) {
      const take = Math.min(need, Math.max(0, batch.quantity - (consumed.get(batch.id) ?? 0)));
      if (!take) continue;
      await tx.inventoryAllocation.create({ data: { orderId, productId: item.productId, batchId: batch.id, quantity: take, unitCost: batch.costPrice } });
      cost += take * Number(batch.costPrice);
      need -= take;
      if (!need) break;
    }
    if (need) {
      await tx.inventoryAllocation.create({ data: { orderId, productId: item.productId, quantity: need, unitCost: Number(item.costPrice) } });
      cost += need * Number(item.costPrice);
    }
    await tx.orderItem.update({ where: { orderId_productId: { orderId, productId: item.productId } }, data: { costTotal: cost, costSource: "dispatch" } });
  }
}

/**
 * After an admin changes the products or quantities of an order that already left
 * the warehouse, redo its stock allocation so remaining stock and costs follow the
 * edited items. Does nothing for orders that have not been dispatched.
 */
export async function reallocateDispatchedOrder(tx: OrderTransaction, orderId: string) {
  const order = await tx.order.findUniqueOrThrow({ where: { id: orderId }, include: { orderitems: true } });
  if (!order.inventoryDispatchedAt || order.inventoryReturnedAt) return false;
  await tx.inventoryAllocation.deleteMany({ where: { orderId, returnedAt: null } });
  await allocateItems(tx, orderId, order.orderitems, order.inventoryDispatchedAt);
  return true;
}
export async function transitionOrder(tx: OrderTransaction, orderId: string, status: string, source: string) {
  if (!allowed.includes(status)) throw new Error("حالة طلب غير صالحة");
  await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${orderId}::uuid FOR UPDATE`;
  const order = await tx.order.findUniqueOrThrow({ where: { id: orderId }, include: { orderitems: { include: { addons: { select: { name: true, qty: true } } } } } });
  if (order.status === status) return false;
  // «معلق» ← «رئيسية»: الطلب أُعيد قبل أن يغادر فعلياً مع المندوب (سُحب من شركة
  // التوصيل). نتراجع عن خروج المخزون — القطع تعود والكلفة المسجّلة تُحذف — ونمسح
  // الباركود حتى يُرسل لاحقاً كشحنة جديدة. بقية الحالات المشحونة تبقى تتطلب استلام الراجع.
  const undoDispatch = order.status === "pending" && status === "home" && !!order.inventoryDispatchedAt && !order.inventoryReturnedAt;
  if (undoDispatch) {
    await tx.inventoryAllocation.deleteMany({ where: { orderId, returnedAt: null } });
    await tx.orderItem.updateMany({ where: { orderId }, data: { costTotal: null, costSource: null } });
  } else if (order.inventoryDispatchedAt && !order.inventoryReturnedAt && ["home", "delete", "banned", "unavailable", "waiting"].includes(status)) {
    throw new Error("استلم الراجع في المخزن قبل إعادة الطلب أو إلغائه");
  }
  if (dispatched.includes(status) && (!order.inventoryDispatchedAt || order.inventoryReturnedAt)) {
    if (order.orderitems.length === 0) throw new Error("الطلب بلا منتجات");
    const now = new Date();
    await allocateItems(tx, orderId, order.orderitems, now);
    await tx.order.update({ where: { id: orderId }, data: { inventoryDispatchedAt: now, inventoryReturnedAt: null } });
  }
  if (status === "returnReceived") {
    await tx.inventoryAllocation.updateMany({ where: { orderId, returnedAt: null }, data: { returnedAt: new Date() } });
  }
  const event = await tx.orderStatusEvent.create({ data: { orderId, fromStatus: order.status, toStatus: status, source } });
  const complete = REVENUE_STATUSES.includes(status);
  await tx.order.update({ where: { id: orderId }, data: {
    status,
    reservationExpiresAt: null,
    isDelivered: complete,
    // isPaid means the customer paid; courier settlement is a separate concept.
    ...(complete ? { isPaid: true, paidAt: order.paidAt ?? new Date() } : {}),
    ...(["returned", "returnReceived"].includes(status) ? { isPaid: false, paidAt: null } : {}),
    ...(complete && !order.deliveredAt ? { deliveredAt: new Date() } : {}),
    ...(status === "returnReceived" ? { inventoryReturnedAt: new Date() } : {}),
    ...(undoDispatch ? {
      inventoryDispatchedAt: null, inventoryReturnedAt: null,
      deliveryTrackingId: null, deliverySentAt: null, deliveryRawStatus: null,
    } : {}),
  } });
  if (status === "home") await reserveOrderStock(tx, orderId);
  if (complete) await tx.storeEvent.createMany({ data: [{ name: "order_delivered", orderId, sessionId: orderId, eventKey: `order_delivered:${orderId}` }], skipDuplicates: true });
  // A single return inquiry per order, regardless of bulk/sync/repeated toggles.
  if (RETURN_INQUIRY_STATUSES.includes(status)) {
    await tx.messageOutbox.upsert({ where: { eventKey: `return-inquiry:${orderId}` }, update: {}, create: {
      orderId, eventKey: `return-inquiry:${orderId}`, template: "order_returned",
      payload: { fullName: order.fullName, phoneNumber: order.phoneNumber, product: orderLinesText(order.orderitems), price: order.totalPrice.toString(), statusEventId: event.id },
    } });
  }
  return true;
}

export async function setOrderStatus(orderId: string, status: string, source: string) {
  return prisma.$transaction(tx => transitionOrder(tx, orderId, status, source), { timeout: 30000 });
}
