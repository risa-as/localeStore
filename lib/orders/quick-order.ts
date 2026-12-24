import { prisma } from "@/db/prisma";
import { insertOrderSchema } from "@/lib/validators";
import { computeItemsPriceTotal, computeLineTotal } from "@/lib/pricing";
import { isAddonsOnly, orderPieces } from "./order-lines";
import { reserveOrderStock } from "./reservations";
import { addonQtyNote, appendNote, decideAddonMerge, decideItemMerge, decideShippingUpdate, differentAddressNote, duplicateNote } from "./merge-policy";
import { sendOrderConfirmation } from "@/lib/whatsapp";
import { orderAddonsRevenue, resolveAddonSelection } from "@/lib/addons";
import { quickOrderCustomerSchema, quickOrderLinesSchema, type QuickOrderCustomer, type QuickOrderLine } from "./quick-order-input";
import type { z } from "zod";

export type QuickOrderData = z.infer<typeof insertOrderSchema>;
type Receipt = { requestKey: string; pageId: string; platform: string; conversationId: string; createdBy: string };
type Options = {
  userId?: string; ip?: string | null; banned?: boolean;
  canMerge: (order: { id: string; userId: string | null }) => Promise<boolean>;
  receipt?: Receipt;
};

/** Shared checkout for landing pages and staff-assisted social orders. */
export async function submitQuickOrder(
  input: QuickOrderData, productId: string, options: Options,
  addons: { addonId: string; qty: number }[] = [],
) {
  return submitQuickOrderItems(input, [{ productId, quantity: input.quantity, selectedColor: input.selectedColor, addons }], options);
}

/** Save one or more distinct products in a single order and reservation. */
export async function submitQuickOrderItems(input: QuickOrderCustomer, lines: QuickOrderLine[], options: Options) {
  const data = quickOrderCustomerSchema.parse(input);
  const requested = quickOrderLinesSchema.parse(lines);
  const quantity = requested.reduce((sum, line) => sum + line.quantity, 0);
  const single = requested.length === 1 ? requested[0] : null;
  // Preserve the existing receipt format for single-item orders. Reordering a
  // multi-item draft must not change its identity on a retry.
  const snapshot = JSON.stringify(single
    ? { ...data, quantity: single.quantity, selectedColor: single.selectedColor, productId: single.productId,
        ...(single.addons?.length ? { addons: single.addons } : {}) }
    : { ...data, items: [...requested].sort((a, b) => a.productId.localeCompare(b.productId)) });
  const result = await prisma.$transaction(async tx => {
    // Serialize same-phone submissions before looking for a recent order.
    // This lock and the product reservation remain held until the same commit.
    await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtextextended(${`quick-order:${data.phoneNumber}`}, 0))`;
    if (options.receipt) {
      const saved = await tx.socialInboxOrder.findUnique({ where: { requestKey: options.receipt.requestKey } });
      if (saved) {
        if (saved.snapshot !== snapshot) throw new Error("هذا الاعتماد حُفظ ببيانات مختلفة؛ افتح الطلب المحفوظ لمراجعته");
        return { orderId: saved.orderId, kind: "duplicate" as const, replay: true };
      }
    }
    const recent = await tx.order.findFirst({
      where: { phoneNumber: data.phoneNumber, status: "home", isArchived: false, createdAt: { gte: new Date(Date.now() - 18 * 3600000) } },
      orderBy: { createdAt: "desc" }, include: { orderitems: { include: { addons: true } } },
    });
    const canMerge = recent ? await options.canMerge(recent) : false;
    // Lock before inserting FK-backed items, so concurrent checkouts do not
    // both hold KEY SHARE locks and then deadlock while upgrading to FOR UPDATE.
    const productIds = [...new Set([...requested.map(line => line.productId), ...(canMerge && recent ? recent.orderitems.map(item => item.productId) : [])])].sort();
    for (const id of productIds) await tx.$queryRaw`SELECT id FROM "Product" WHERE id=${id}::uuid FOR UPDATE`;
    const productsById = new Map((await tx.product.findMany({ where: { id: { in: productIds } } })).map(product => [product.id, product]));
    const requestedItems = requested.map(line => {
      const product = productsById.get(line.productId);
      if (!product || product.isArchived || product.slug === "unlinked-ad-spend")
        throw new Error(product ? `المنتج لم يعد متاحاً: ${product.name}` : "أحد المنتجات لم يعد متاحاً");
      if (line.quantity > 0 && product.colors.length && (!line.selectedColor || !product.colors.includes(line.selectedColor)))
        throw new Error(`اختر لوناً من الألوان المتاحة للمنتج «${product.name}»`);
      return {
        productId: product.id, slug: product.slug, name: product.name, qty: line.quantity,
        image: product.images[0] || "/placeholder.jpg", price: product.price, costPrice: product.costPrice,
        offersSnapshot: product.offers, lineTotal: computeLineTotal({ quantity: line.quantity, unitPrice: Number(product.price), offers: product.offers }),
        selectedColor: line.quantity > 0 ? line.selectedColor : null,
        shippingPrice: product.shippingPrice,
      };
    });
    // الإضافات المختارة لكل منتج — لقطة الاسم والسعر والكلفة من الإضافة الحالية.
    const addonsByProduct = new Map<string, Awaited<ReturnType<typeof resolveAddonSelection>>>();
    for (const line of requested) addonsByProduct.set(line.productId, await resolveAddonSelection(tx, line.productId, line.addons));
    const createAddons = async (orderId: string, productIds: string[]) => {
      const rows = productIds.flatMap(productId => (addonsByProduct.get(productId) ?? []).map(a => ({ ...a, orderId, productId })));
      if (rows.length) await tx.orderItemAddon.createMany({ data: rows });
    };
    const actualShippingCost = async () => {
      const settings = await tx.shippingSettings.upsert({ where: { id: "default" }, create: { id: "default", baghdadCost: 4, othersCost: 5 }, update: {} });
      return Number(data.governorate === "Baghdad" ? settings.baghdadCost : settings.othersCost);
    };
    let orderId: string;
    let kind: "created" | "merged" | "duplicate";
    if (recent && canMerge) {
      const shipping = decideShippingUpdate(recent, data);
      let notes = recent.notes;
      // منتج كان «إضافات فقط» وطلبه الزبون الآن: يُستبدل بنده الصفري بالبند الحقيقي.
      const filled = new Map<string, (typeof requestedItems)[number]>();
      const additions = requestedItems.filter(item => {
        const decision = decideItemMerge(recent.orderitems.find(existing => existing.productId === item.productId)?.qty, item.qty);
        if (decision.kind === "append") return true;
        if (decision.kind === "fill") filled.set(item.productId, item);
        if (decision.kind === "duplicate") notes = appendNote(notes, duplicateNote(item.name, item.qty));
        return false;
      });
      // منتج مكرر: الإضافات غير الموجودة في الطلب تُلحق ببنده، والموجودة لا يُجمع عددها —
      // الزبون الذي يعيد إرسال الطلب نفسه كان يُحاسَب على إضافاته مرة عن كل إرسال.
      for (const item of requestedItems.filter(item => !additions.includes(item))) {
        const current = recent.orderitems.find(existing => existing.productId === item.productId)?.addons ?? [];
        const merge = decideAddonMerge(current, addonsByProduct.get(item.productId) ?? []);
        addonsByProduct.set(item.productId, merge.append);
        for (const addon of merge.differentQty) notes = appendNote(notes, addonQtyNote(addon));
      }
      const addonOnly = requestedItems.filter(item => !additions.includes(item) && (addonsByProduct.get(item.productId)?.length ?? 0) > 0);
      await createAddons(recent.id, addonOnly.map(item => item.productId));
      for (const item of addonOnly) notes = appendNote(notes, `أُضيفت إضافات لـ«${item.name}» في طلب لاحق`);
      kind = additions.length || addonOnly.length || filled.size ? "merged" : "duplicate";
      if (shipping.kind === "keep") notes = appendNote(notes, differentAddressNote(shipping.incoming));
      if (additions.length) await tx.orderItem.createMany({ data: additions.map(item => ({ ...item, orderId: recent.id })) });
      await createAddons(recent.id, additions.map(item => item.productId));
      for (const [productId, item] of filled)
        await tx.orderItem.update({ where: { orderId_productId: { orderId: recent.id, productId } }, data: item });
      const items = [...recent.orderitems.map(item => filled.get(item.productId) ?? item), ...additions];
      const itemsPrice = computeItemsPriceTotal(items.map(item => ({ productId: item.productId, unitPrice: Number(item.price), quantity: item.qty })), new Map([...productsById].map(([id, product]) => [id, product.offers])));
      const shippingPrice = items.length ? Math.max(...items.map(item => Number(item.shippingPrice))) : 0;
      const addonsPrice = await orderAddonsRevenue(tx, recent.id);
      await tx.order.update({ where: { id: recent.id }, data: {
        totalPrice: itemsPrice + addonsPrice + shippingPrice, shippingPrice, quantity: items.reduce((sum, item) => sum + item.qty, 0), notes,
        ...(shipping.kind === "update" ? { fullName: data.fullName, governorate: data.governorate, address: data.address, actualShippingCost: await actualShippingCost() } : {}),
        // A staff-assisted order belongs to the customer; never reassign it to the operator.
        ...(options.userId ? { userId: options.userId } : {}),
      } });
      orderId = recent.id;
    } else {
      const itemsPrice = computeItemsPriceTotal(requestedItems.map(item => ({ productId: item.productId, unitPrice: Number(item.price), quantity: item.qty })), new Map(requestedItems.map(item => [item.productId, item.offersSnapshot])));
      const shippingPrice = Math.max(...requestedItems.map(item => Number(item.shippingPrice)));
      const addonsPrice = [...addonsByProduct.values()].flat().reduce((sum, a) => sum + Number(a.price) * a.qty, 0);
      const order = await tx.order.create({ data: {
        ...data, quantity, totalPrice: itemsPrice + addonsPrice + shippingPrice, shippingPrice,
        status: options.banned ? "banned" : "home", actualShippingCost: await actualShippingCost(),
        userId: options.userId, ip: options.ip,
      } });
      orderId = order.id; kind = "created";
      await tx.orderItem.createMany({ data: requestedItems.map(item => ({ ...item, orderId })) });
      await createAddons(orderId, requestedItems.map(item => item.productId));
    }
    await reserveOrderStock(tx, orderId);
    if (options.receipt) await tx.socialInboxOrder.create({ data: { ...options.receipt, snapshot, orderId } });
    return { orderId, kind, replay: false };
  }, { timeout: 15000 });

  // Sending is outside the transaction; a duplicate or an HTTP retry never sends again.
  if (result.kind !== "duplicate") {
    try {
      const order = await prisma.order.findUnique({ where: { id: result.orderId }, include: { orderitems: { include: { addons: true } } } });
      if (order) await sendOrderConfirmation({ fullName: order.fullName, phoneNumber: order.phoneNumber,
        product: order.orderitems.flatMap(item => [...(isAddonsOnly(item) ? [] : [item.name]), ...item.addons.map(a => `${a.name}${a.qty > 1 ? ` ×${a.qty}` : ""}`)]).join(" + "), quantity: orderPieces(order.orderitems),
        itemsPrice: Number(order.totalPrice) - Number(order.shippingPrice), shippingPrice: Number(order.shippingPrice) });
    } catch (error) { console.error("Quick-order confirmation failed", error); }
  }
  return result;
}
