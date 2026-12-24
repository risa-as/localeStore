"use server";
import { submitQuickOrder } from "@/lib/orders/quick-order";
import { addonsTotals, applyOrderAddonEdits, loadAddonOptions, markAddonStock, orderAddonsRevenue } from "@/lib/addons";
import { itemMoney, itemRawValue } from "@/lib/orders/profit-breakdown";
import { isAddonsOnly, orderLines, orderLinesText, orderPieces } from "@/lib/orders/order-lines";
import { buildDeliveryNotes } from "@/lib/delivery/notes";
import { reserveOrderStock } from "@/lib/orders/reservations";
import { syncModonOrders as syncModonOrdersInternal } from "@/lib/orders/internal-operations";
import { requireStaff, requireAdministrator, requireUser } from "@/lib/authorization";
import { reallocateDispatchedOrder, setOrderStatus, transitionOrder } from "@/lib/orders/status-service";
import { after } from "next/server";
import { processReturnOutbox } from "@/lib/orders/message-outbox";
import { getExpenseStatsForPeriod } from "./expense.actions";
import { getAvailableStock, getAvailableStocks } from "@/lib/inventory";
import { EXCLUDE_INTERNAL_PRODUCTS } from "@/lib/constants/internal-products";
import { cookies, headers } from "next/headers";
import { assertOrderAccess, grantOrderAccess, hasOrderAccess } from "@/lib/orders/access";
import { isRedirectError } from "next/dist/client/components/redirect-error";
import { auth } from "@/auth";
import { convertToPlainObject, formatError } from "../utils";
import { getMyCart } from "./cart.actions";
import { insertOrderSchema, updateOrderSchema } from "../validators";
import { prisma } from "@/db/prisma";
import { CartItem } from "@/types";
import { revalidatePath } from "next/cache";
import { PAGE_SIZE } from "../constants";
import { REVENUE_STATUSES } from "../constants/order-statuses";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { getDeliveryProvider, type DeliveryOrderInput } from "@/lib/delivery";
import { buildFefoContexts, saleKey } from "@/lib/fefo-cogs";
import { computeItemsPriceTotal, computeLineTotal, computeOrderPricing, toIqdAmount } from "@/lib/pricing";
import { sendCAPIEvent } from "@/lib/actions/facebook.actions";
import { splitRemoteByStart } from "@/lib/delivery/remote-history";
import { sendOrderConfirmation, sendOrderReturned } from "@/lib/whatsapp";
import {
  appendNote,
  decideItemMerge,
  decideShippingUpdate,
  differentAddressNote,
  duplicateNote,
} from "@/lib/orders/merge-policy";

/**
 * يرسل رسالة واتساب بالحالة النهائية للطلب.
 *
 * تُقرأ الأصناف من قاعدة البيانات بعد الحفظ، فتعكس الرسالة ما سيصل الزبون فعلاً
 * لا ما أرسله في النموذج. كانت الرسالة تُرسَل في مسار واحد فقط (طلب جديد من
 * صفحة الهبوط): لا شيء من المتجر، ولا شيء عند الدمج — فيبقى الزبون بلا تأكيد
 * فيعيد الطلب.
 *
 * لا ترمي أبداً: فشل الإشعار لا يُسقط الطلب.
 */
async function notifyOrderState(
  orderId: string,
  fullName: string,
  phoneNumber: string,
) {
  try {
    const order = await prisma.order.findUnique({
      where: { id: orderId },
      include: { orderitems: { include: { addons: { select: { name: true, qty: true } } } } },
    });
    if (!order) return;

    const productNames =
      orderLines(order.orderitems).map((i) => i.name).join(" + ") || "طلب إلكتروني";
    const quantity = orderPieces(order.orderitems);
    const shippingPrice = Number(order.shippingPrice);
    const itemsPrice = Number(order.totalPrice) - shippingPrice;

    await sendOrderConfirmation({
      fullName,
      phoneNumber,
      product: productNames,
      quantity,
      itemsPrice,
      shippingPrice,
    });
  } catch (error) {
    console.error(`⚠️ تعذّر إرسال رسالة واتساب للطلب ${orderId}:`, error);
  }
}

// يبني مدخل التوصيل الموحّد من بيانات الطلب.
// يطبّق ×1000 على السعر المختصر (طريقة تخزيننا)، ويجمّع أسماء المنتجات.
function buildDeliveryInput(o: {
  id?: string;
  fullName?: string | null;
  phoneNumber?: string | null;
  governorate?: string | null;
  address?: string | null;
  quantity?: number | null;
  totalPrice?: Prisma.Decimal | number | string | null;
  notes?: string | null;
  orderitems?: { name: string; qty: number; selectedColor?: string | null; addons?: { name: string; qty: number }[] }[] | null;
}): DeliveryOrderInput {
  const price = toIqdAmount(o.totalPrice);
  const productNames =
    o.orderitems && o.orderitems.length > 0
      ? o.orderitems
          .flatMap((i) =>
            // «إضافات فقط»: أسماء الإضافات بدل المنتج الذي لا يُشحن (عددها في الملاحظة).
            isAddonsOnly(i)
              ? (i.addons ?? []).map((a) => a.name)
              : i.selectedColor
                ? `${i.name} (${i.selectedColor})`
                : i.name,
          )
          .join(" + ")
      : "طلب إلكتروني";
  return {
    clientName: o.fullName ?? "",
    phone: o.phoneNumber ?? "",
    governorate: o.governorate ?? "",
    address: o.address ?? undefined,
    itemsNumber: o.quantity || orderPieces(o.orderitems ?? []) || 1,
    price,
    productNames,
    // ملاحظة الطلب + اللون + الإضافات وعددها (انظر lib/delivery/notes.ts).
    notes: buildDeliveryNotes(o.notes, o.orderitems),
    referenceId: o.id ?? undefined,
  };
}

// Helper to check for fraud
async function checkForFraud(
  ip: string,
  newPhone: string,
  newGov: string,
): Promise<boolean> {
  if (!ip) return false;

  // Get all previous orders from this IP
  const existingOrders = await prisma.order.findMany({
    where: { ip },
    select: { phoneNumber: true, governorate: true, status: true },
  });

  if (existingOrders.length === 0) return false;

  // Check if any previous order from this IP is already banned
  if (existingOrders.some((o) => o.status === "banned")) {
    return true;
  }

  // Collect unique phone numbers and governorates
  const phoneNumbers = new Set(existingOrders.map((o) => o.phoneNumber));
  const governorates = new Set(existingOrders.map((o) => o.governorate));

  // Add the new details
  phoneNumbers.add(newPhone);
  governorates.add(newGov);

  // Fraud Logic:
  // 1. More than 2 different phone numbers
  // 2. More than 1 different governorate (i.e. different governorates)
  if (phoneNumbers.size > 2 || governorates.size > 1) {
    return true;
  }

  return false;
}

// Actual shipping cost paid to the delivery company — reads from DB settings
async function getActualShippingCost(governorate: string): Promise<number> {
  const settings = await prisma.shippingSettings.upsert({
    where: { id: "default" },
    create: { id: "default", baghdadCost: 4, othersCost: 5 },
    update: {},
  });
  return governorate === "Baghdad"
    ? Number(settings.baghdadCost)
    : Number(settings.othersCost);
}

// عروض المنتجات لعناصر طلب — تُستخدم لتسعير القطعتين فأكثر من حقل «العروض»
async function getOffersByProductId(
  client: Pick<typeof prisma, "product">,
  productIds: string[],
): Promise<Map<string, string | null | undefined>> {
  const products = await client.product.findMany({
    where: { id: { in: productIds } },
    select: { id: true, offers: true },
  });
  return new Map(products.map((p) => [p.id, p.offers]));
}

/**
 * The message a customer sees when an order fails. Our own checks throw Arabic
 * messages meant for the customer; anything else (database, network) gets a
 * plain Arabic retry message instead of the generic English one.
 */
function customerOrderError(error: unknown) {
  if (error instanceof z.ZodError) return "يرجى التأكد من بيانات الطلب ثم المحاولة مرة أخرى";
  if (error instanceof Error && /\p{Script=Arabic}/u.test(error.message)) return error.message;
  return "تعذّر إرسال الطلب، يرجى المحاولة مرة أخرى";
}

// Create Quick Order (Direct from Landing Page)
export async function createQuickOrder(
  data: z.infer<typeof insertOrderSchema>,
  productId: string,
  addons: { addonId: string; qty: number }[] = [],
) {
  try {
    const orderData = insertOrderSchema.parse(data);
    const session = await auth();
    const ip = (await headers()).get("x-forwarded-for");
    const staff = session?.user?.role === "admin" || session?.user?.role === "employee";
    const isFraud = staff ? false : await checkForFraud(ip || "", orderData.phoneNumber, orderData.governorate);
    const result = await submitQuickOrder(orderData, productId, {
      userId: session?.user?.id, ip, banned: isFraud, canMerge: hasOrderAccess,
    }, addons);
    const cookieStore = await cookies();
    cookieStore.set("guest-shipping-info", JSON.stringify({
      fullName: orderData.fullName, streetAddress: orderData.address, city: orderData.governorate,
      phoneNumber: orderData.phoneNumber, postalCode: "00000", country: "Iraq",
    }), { expires: new Date(Date.now() + 30 * 86400000), path: "/" });
    await grantOrderAccess(result.orderId);
    const duplicate = result.kind === "duplicate";
    return { success: true, message: duplicate ? "طلبك السابق ما زال قيد التجهيز — لم نُضِف قطعة ثانية"
      : result.kind === "merged" ? "تم تحديث طلبك بنجاح" : "Order created",
      redirectTo: isFraud && result.kind === "created" ? "https://www.facebook.com"
        : `/thank-you?orderId=${result.orderId}${duplicate ? "&dup=1" : ""}` };
  } catch (error) {
    console.error("Error in createQuickOrder:", error);
    if (isRedirectError(error)) throw error;
    return { success: false, message: customerOrderError(error) };
  }
}

// Create Order and order items
export async function createOrder(data: z.infer<typeof insertOrderSchema>) {
  try {
    const cart = await getMyCart();

    if (!cart || cart.items.length === 0) {
      return {
        success: false,
        message: "Your Cart Is Empty",
        redirectTo: "/cart",
      };
    }

    const orderData = insertOrderSchema.parse(data);

    // Get product offers first — التسعير يعتمد على عرض كل منتج
    const productIds = cart.items.map((item) => item.productId);
    for (const item of cart.items) {
      const product = await prisma.product.findUnique({ where: { id: item.productId } });
      if (!product || product.isArchived || item.qty < 1 || !Number.isInteger(item.qty)) {
        return { success: false, message: `الكمية غير متاحة: ${item.name}` };
      }
    }
    const offersByProduct = await getOffersByProductId(prisma, productIds);

    // Calculate total price from cart items
    const itemsPrice = computeItemsPriceTotal(
      cart.items.map((item: CartItem) => ({
        productId: item.productId,
        unitPrice: Number(item.price),
        quantity: item.qty,
      })),
      offersByProduct,
    );
    const shippingPrice =
      cart.items.length > 0
        ? Math.max(...cart.items.map((item) => Number(item.shippingPrice)))
        : 0;
    const price = itemsPrice + shippingPrice;

    const session = await auth();
    const userId = session?.user?.id;

    // Check for existing order within 18 hours
    const cutoffDate = new Date(Date.now() - 18 * 60 * 60 * 1000);
    const recentOrder = await prisma.order.findFirst({
      where: {
        phoneNumber: orderData.phoneNumber,
        createdAt: { gte: cutoffDate },
        status: "home",
      },
      include: { orderitems: true },
    });

    if (recentOrder && await hasOrderAccess(recentOrder)) {
      // MERGE LOGIC FOR CART
      // نفس القاعدة: المنتج الموجود لا تُجمَع كميته، والمنتج الجديد يُضاف.
      const shippingDecision = decideShippingUpdate(recentOrder, orderData);
      let notes = recentOrder.notes;
      let duplicateCount = 0;
      let appendedItemCount = 0;

      for (const item of cart.items as CartItem[]) {
        const existing = recentOrder.orderitems.find(
          (oi) => oi.productId === item.productId,
        );
        const decision = decideItemMerge(existing?.qty, item.qty).kind;
        if (decision === "duplicate") {
          duplicateCount += 1;
          notes = appendNote(notes, duplicateNote(item.name, item.qty));
        } else {
          appendedItemCount += 1;
        }
      }
      if (shippingDecision.kind === "keep") {
        notes = appendNote(notes, differentAddressNote(shippingDecision.incoming));
      }

      await prisma.$transaction(async (tx) => {
        for (const item of cart.items as CartItem[]) {
          const existingItem = recentOrder.orderitems.find(
            (oi) => oi.productId === item.productId,
          );

          if (existingItem && decideItemMerge(existingItem.qty, item.qty).kind === "fill") {
            // كان «إضافات فقط» — الزبون يطلب المنتج نفسه الآن
            await tx.orderItem.update({
              where: { orderId_productId: { orderId: recentOrder.id, productId: item.productId } },
              data: {
                qty: item.qty, price: item.price, costPrice: item.costPrice, offersSnapshot: item.offers,
                lineTotal: computeLineTotal({ quantity: item.qty, unitPrice: Number(item.price), offers: item.offers }),
              },
            });
          } else if (!existingItem) {
            // Create new item
            await tx.orderItem.create({
              data: {
                orderId: recentOrder.id,
                productId: item.productId,
                slug: item.slug,
                name: item.name,
                qty: item.qty,
                image: item.image,
                price: item.price,
                costPrice: item.costPrice,
                offersSnapshot: item.offers,
                lineTotal: computeOrderPricing({ quantity: item.qty, unitPrice: Number(item.price), shippingPrice: 0, offers: item.offers }).itemsPrice,
                shippingPrice: item.shippingPrice,
              },
            });
          }
        }

        // Recalculate Total Price
        const updatedItems = await tx.orderItem.findMany({
          where: { orderId: recentOrder.id },
        });

        // Items Price — بتسعير العروض لكل منتج على حدة
        const mergedOffers = await getOffersByProductId(
          tx,
          updatedItems.map((item) => item.productId),
        );
        const newItemsPrice = computeItemsPriceTotal(
          updatedItems.map((item) => ({
            productId: item.productId,
            unitPrice: Number(item.price),
            quantity: item.qty,
          })),
          mergedOffers,
        );

        // Flat Shipping
        const newShippingPrice =
          updatedItems.length > 0
            ? Math.max(
                ...updatedItems.map((item) => Number(item.shippingPrice)),
              )
            : 0;

        // إضافات الطلب القائم جزء من إجماليه — إعادة الحساب بدونها تُسقط سعرها.
        const newAddonsPrice = await orderAddonsRevenue(tx, recentOrder.id);
        const newTotalPrice = newItemsPrice + newAddonsPrice + newShippingPrice;
        const newQuantity = updatedItems.reduce(
          (acc, item) => acc + item.qty,
          0,
        );

        await tx.order.update({
          where: { id: recentOrder.id },
          data: {
            totalPrice: newTotalPrice,
            shippingPrice: newShippingPrice,
            quantity: newQuantity,
            notes,
            // وجهة مختلفة ⇒ لا يُغيَّر عنوان الطلب القائم ولا كلفة توصيله.
            ...(shippingDecision.kind === "update"
              ? {
                  fullName: orderData.fullName,
                  governorate: orderData.governorate,
                  address: orderData.address,
                  actualShippingCost: await getActualShippingCost(
                    orderData.governorate,
                  ),
                }
              : {}),
            userId: userId ?? recentOrder.userId,
          },
        });

        // Clear cart
        await tx.cart.update({
          where: { id: cart.id },
          data: {
            items: [],
            totalPrice: 0,
            shippingPrice: 0,
            itemsPrice: 0,
          },
        });

      await reserveOrderStock(tx, recentOrder.id);
});

      const cookieStore = await cookies();
      cookieStore.delete("guest-shipping-info");

      // إذا كانت السلة كلها منتجات موجودة في الطلب السابق، لم يتغير محتوى الطلب
      // ولا داعي لإرسال تأكيد واتساب ثانٍ. السلة المختلطة تُرسل تأكيداً واحداً لأن
      // المنتجات الجديدة أُضيفت فعلاً.
      const isDuplicate = appendedItemCount === 0 && duplicateCount > 0;
      if (appendedItemCount > 0) {
        await notifyOrderState(
          recentOrder.id,
          orderData.fullName,
          orderData.phoneNumber,
        );
      }

      return {
        success: true,
        message: isDuplicate
          ? "طلبك السابق ما زال قيد التجهيز — لم نُضِف نسخة ثانية من المنتج"
          : "Order Updated Successfully",
        redirectTo: `/thank-you?orderId=${recentOrder.id}${isDuplicate ? "&dup=1" : ""}`,
      };
    }

    // Capture IP
    const ip = (await headers()).get("x-forwarded-for");

    // Check for fraud
    // Exempt Admin and Employees
    const isAdminOrEmployee =
      session?.user?.role === "admin" || session?.user?.role === "employee";
    const isFraud = isAdminOrEmployee
      ? false
      : await checkForFraud(
          ip as string,
          orderData.phoneNumber,
          orderData.governorate,
        );

    // Create a transaction to create order and order items in database
    const insertedOrderId = await prisma.$transaction(async (tx) => {
      // Create order
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const { selectedColor, ...orderDataWithoutColor } = orderData;
      const insertedOrder = await tx.order.create({
        data: {
          ...orderDataWithoutColor,
          totalPrice: price,
          shippingPrice: shippingPrice,
          userId,
          status: isFraud ? "banned" : "home",
          actualShippingCost: await getActualShippingCost(
            orderData.governorate,
          ),
          ip: ip as string,
        },
      });
      // Create order items from the cart items
      for (const item of cart.items as CartItem[]) {
        await tx.orderItem.create({
          data: {
            orderId: insertedOrder.id,
            productId: item.productId,
            slug: item.slug,
            name: item.name,
            qty: item.qty,
            image: item.image,
            price: item.price,
            costPrice: item.costPrice,
                offersSnapshot: item.offers,
                lineTotal: computeOrderPricing({ quantity: item.qty, unitPrice: Number(item.price), shippingPrice: 0, offers: item.offers }).itemsPrice,
            shippingPrice: item.shippingPrice,
          },
        });
      }
      // Clear cart
      await tx.cart.update({
        where: { id: cart.id },
        data: {
          items: [],
          totalPrice: 0,
          shippingPrice: 0,
          itemsPrice: 0,
        },
      });

      await reserveOrderStock(tx, insertedOrder.id);
      return insertedOrder.id;
    });

    if (!insertedOrderId) throw new Error("Order not created");

    const cookieStore = await cookies();
    cookieStore.delete("guest-shipping-info");

    // تأكيد واتساب لطلبات المتجر — لم تكن تُرسَل إطلاقاً من هذا المسار، فيبقى
    // زبون المتجر بلا أي إشعار فيعيد الطلب ظنّاً أنه لم ينجح.
    // الطلبات المشبوهة (status: banned) مستثناة.
    if (!isFraud) {
      await notifyOrderState(
        insertedOrderId,
        orderData.fullName,
        orderData.phoneNumber,
      );
    }

    await grantOrderAccess(insertedOrderId);
    return {
      success: true,
      message: "Order created",
      redirectTo: isFraud
        ? "https://www.facebook.com"
        : `/order-completed/${insertedOrderId}`, // Use order-completed for typical checkout? Or thank-you?
      // The original code used order-completed. I should stick to it.
      // Wait, createQuickOrder uses thank-you.
      // User didn't specify page, just message. I will use original redirects.
    };
  } catch (error) {
    console.error("Error in createQuickOrder:", error);
    if (isRedirectError(error)) throw error;
    return { success: false, message: customerOrderError(error) };
  }
}

// Get Order By Id
export async function getOrderById(orderId: string) {
  await assertOrderAccess(await prisma.order.findUnique({ where: { id: orderId }, select: { id: true, userId: true } }));
  const data = await prisma.order.findFirst({
    where: { id: orderId },
    include: {
      orderitems: {
        include: {
          product: { select: { categories: true } },
          // بلا كلفة: هذا السجل يصل إلى متصفح الزبون.
          addons: { select: { id: true, name: true, price: true, qty: true } },
        },
      },
      // لا نُعيد سجل المستخدم كاملاً: `user: true` كان يُخرج `password` (تجزئة
      // كلمة المرور) والعنوان ووسيلة الدفع من إجراء خادم عام يُنادى من المتصفح.
      user: { select: { id: true, name: true, email: true } },
    },
  });
  return convertToPlainObject(data);
}

/**
 * بيانات صفحة الشكر — بلا أي معلومات شخصية.
 *
 * تُرسل حدث الشراء إلى Conversions API من الخادم (حيث تبقى بيانات المطابقة:
 * البريد والهاتف والاسم)، وتُعيد للمتصفح ما يلزم حدث البكسل والتحويل فقط.
 * بديل استدعاء `getOrderById` من العميل، الذي كان يُنزل بيانات الزبون كاملة
 * إلى أي متصفح يملك معرّف الطلب.
 *
 * معرّف الحدث `purchase-${orderId}` ثابت: تحديث الصفحة لا يُنتج شراءً ثانياً،
 * والنسختان (متصفح/خادم) تُدمجان عند ميتا.
 */
export async function getThankYouPurchaseData(orderId: string) {
  await assertOrderAccess(await prisma.order.findUnique({ where: { id: orderId }, select: { id: true, userId: true } }));
  const order = await prisma.order.findFirst({
    where: { id: orderId },
    include: {
      orderitems: { include: { product: { select: { categories: true } }, addons: { select: { name: true, qty: true } } } },
      user: { select: { email: true } },
    },
  });
  if (!order) return null;

  const eventId = `purchase-${order.id}`;
  const value = toIqdAmount(order.totalPrice);
  const contentIds = order.orderitems.map((item) => item.productId);
  const [firstName, ...restName] = (order.fullName ?? "").trim().split(/\s+/);

  await sendCAPIEvent("Purchase", eventId, {
    eventSourceUrl: null,
    value,
    currency: "IQD",
    content_ids: contentIds,
    content_type: "product",
    content_name: `Order ${order.id}`,
    email: order.user?.email,
    phone: order.phoneNumber,
    firstName: firstName || undefined,
    lastName: restName.join(" ") || undefined,
    city: order.governorate,
    country: "IQ",
    externalId: order.id,
  }).catch(() => {});

  return {
    eventId,
    value,
    currency: "IQD",
    contentIds,
    numItems: order.orderitems.length,
    redirectCategory: order.orderitems[0]?.product?.categories?.[0] ?? "",
    // ملخّص الطلب ليراه الزبون على الصفحة — لا بيانات شخصية فيه (لا اسم ولا هاتف
    // ولا عنوان). صفحة الشكر كانت لا تعرض شيئاً، فيعيد الزبون الطلب ظنّاً أنه لم
    // ينجح؛ وهذا سبب مشكلة مضاعفة الكمية من أصلها.
    summary: {
      orderNo: order.id.slice(0, 8).toUpperCase(),
      status: order.status,
      totalPrice: toIqdAmount(order.totalPrice),
      shippingPrice: toIqdAmount(order.shippingPrice),
      items: orderLines(order.orderitems),
    },
  };
}

// Get All Orders
export async function getAllOrders({
  limit = PAGE_SIZE,
  page,
  query,
  status,
  sort,
}: {
  limit?: number;
  page: number;
  query: string;
  status?: string;
  sort?: string;
}) {
  await requireStaff();
  const queryFilter = buildOrdersFilter(query, status);

  // Handle Product Sorting
  if (sort === "product") {
    // 1. Fetch all matching orders with their items (lightweight)
    const allMatching = await prisma.order.findMany({
      where: { ...queryFilter },
      select: {
        id: true,
        orderitems: {
          select: { name: true },
          take: 1,
        },
      },
    });

    // 2. Sort in memory
    allMatching.sort((a, b) => {
      const nameA = a.orderitems[0]?.name || "";
      const nameB = b.orderitems[0]?.name || "";
      return nameA.localeCompare(nameB, "ar");
    });

    // 3. Paginate
    const totalCount = allMatching.length;
    const startIndex = (page - 1) * limit;
    const slicedIds = allMatching
      .slice(startIndex, startIndex + limit)
      .map((o) => o.id);

    // 4. Fetch full data for the page
    // Note: findMany with 'in' does NOT guarantee order. We must re-sort manually.
    const pageData = await markAddonStock(await prisma.order.findMany({
      where: { id: { in: slicedIds } },
      include: { orderitems: { include: { addons: true } } },
    }));

    // Re-sort to match the sliced order
    const sortedPageData = slicedIds.map(
      (id) => pageData.find((o) => o.id === id)!,
    );

    return {
      data: convertToPlainObject(sortedPageData),
      totalPages: Math.ceil(totalCount / limit),
    };
  }

  // Default Sorting (Date)
  const data = await markAddonStock(await prisma.order.findMany({
    where: {
      ...queryFilter,
    },
    include: {
      orderitems: { include: { addons: true } },
    },
    orderBy: { createdAt: "desc" },
    take: limit,
    skip: (page - 1) * limit,
  }));

  const dataCount = await prisma.order.count({ where: queryFilter });
  return {
    data: convertToPlainObject(data),
    totalPages: Math.ceil(dataCount / limit),
  };
}

// Get All Orders For Export (No Pagination)
// Get All Orders For Export (No Pagination)
/** Shared search/status filter so the summary always matches the listed rows. */
function buildOrdersFilter(query: string, status?: string) {
  // معرّف طلب كامل (رابط من صفحة الأرباح): ذلك الطلب وحده، حتى لو كان مؤرشفاً.
  if (z.string().uuid().safeParse(query).success) return { id: query, wholesale: null, ...(status && status !== "all" ? { status } : {}) };

  const filter: Prisma.OrderWhereInput =
    query && query !== "all"
      ? {
          OR: [
            { fullName: { contains: query, mode: "insensitive" } },
            { phoneNumber: { contains: query, mode: "insensitive" } },
            { address: { contains: query, mode: "insensitive" } },
            { governorate: { contains: query, mode: "insensitive" } },
            { deliveryTrackingId: { contains: query, mode: "insensitive" } },
            // اسم المنتج — يطابق أي صنف داخل الطلب
            {
              orderitems: {
                some: { name: { contains: query, mode: "insensitive" } },
              },
            },
          ],
        }
      : {};

  if (status && status !== "all") filter.status = status;
  filter.isArchived = false;
  // مبيعات الجملة تُدار في /admin/wholesale — لا تُخلط بطلبات المفرد ومدن.
  filter.wholesale = null;
  return filter;
}

/**
 * Totals for the orders page header cards.
 *
 * Deliberately scoped to the SAME filter as the table below it (status tab +
 * search), so the cards describe what is on screen rather than the whole table —
 * otherwise the numbers contradict the rows the admin is looking at.
 */
export async function getOrdersSummaryStats({
  query,
  status,
}: {
  query: string;
  status?: string;
}) {
  await requireStaff();
  const result = await prisma.order.aggregate({
    where: buildOrdersFilter(query, status),
    _count: { _all: true },
    _sum: {
      totalPrice: true,
      actualShippingCost: true,
      shippingPrice: true,
    },
  });

  const totalValue = Number(result._sum.totalPrice ?? 0);
  const actualShippingCost = Number(result._sum.actualShippingCost ?? 0);
  const chargedShipping = Number(result._sum.shippingPrice ?? 0);

  return {
    orderCount: result._count._all,
    totalValue,
    actualShippingCost,
    chargedShipping,
    // What actually reaches the business: the courier collects the full order
    // amount from the customer and deducts its own fee before remitting, so the
    // ACTUAL shipping cost is the right subtrahend — not the amount charged to
    // the customer. This matches `orderNetRevenue` on the profit page.
    netAfterShipping: totalValue - actualShippingCost,
  };
}

export async function getAllOrdersForExport({
  query,
  status,
  sort,
}: {
  query: string;
  status?: string;
  sort?: string;
}) {
  await requireStaff();
  const queryFilter = buildOrdersFilter(query, status);

  const data = await prisma.order.findMany({
    where: {
      ...queryFilter,
    },
    orderBy: { createdAt: "desc" },
    include: {
      orderitems: { include: { addons: true } },
    },
  });

  if (sort === "product") {
    data.sort((a, b) => {
      const nameA = a.orderitems[0]?.name || "";
      const nameB = b.orderitems[0]?.name || "";
      return nameA.localeCompare(nameB, "ar");
    });
  }

  return convertToPlainObject(data);
}

// Get My Orders
export async function getMyOrders({
  limit = PAGE_SIZE,
  page,
}: {
  limit?: number;
  page: number;
  query?: string;
}) {
  const session = await requireUser();

  const data = await prisma.order.findMany({
    where: { userId: session.user.id },
    orderBy: { createdAt: "desc" },
    take: limit,
    skip: (page - 1) * limit,
  });

  const dataCount = await prisma.order.count({
    where: { userId: session.user.id },
  });

  return {
    data: convertToPlainObject(data),
    totalPages: Math.ceil(dataCount / limit),
  };
}

// Delete an Order
export async function deleteOrder(id: string) {
  await requireStaff();
  try {
    const res = await prisma.order.findFirst({
      where: { id },
    });
    if (res?.status === "delete") {
      await prisma.order.update({
        where: { id },
        data: { isArchived: true },
      });
    } else {
      if (!res || !["home", "banned", "unavailable", "waiting"].includes(res.status)) {
        return { success: false, message: "لا يمكن حذف طلب خرج للتوصيل؛ حدّث حالته للحفاظ على المخزون والتاريخ المالي" };
      }
      await prisma.order.update({
        where: { id },
        data: {
          status: "delete",
        },
      });
    }

    revalidatePath("/admin/orders");
    return {
      success: true,
      message: "Order Deleted Successfully",
    };
  } catch (error) {
    const { success, formError } = formatError(error);
    return {
      success,
      message: formError,
    };
  }
}

export async function searchOrderProducts(query: string) {
  await requireStaff();
  const name = z.string().trim().min(1).max(120).parse(query);
  const products = await prisma.product.findMany({
    where: { ...EXCLUDE_INTERNAL_PRODUCTS, name: { contains: name, mode: "insensitive" } },
    select: { id: true, name: true, stock: true, price: true, offers: true, colors: true },
    orderBy: [{ name: "asc" }, { id: "asc" }],
    take: 20,
  });
  const available = await getAvailableStocks(products);
  return products.map(({ id, name, price, offers, colors }) => ({
    id, name, price: Number(price), offers, colors, available: available.get(id) ?? 0,
  }));
}

/** إضافات منتجات الطلب وألوانها — لشاشة التعديل. */
export async function getOrderItemOptions(productIds: string[]) {
  await requireStaff();
  const ids = z.array(z.string().uuid()).max(100).parse(productIds);
  const [addons, products] = await Promise.all([
    loadAddonOptions(ids),
    prisma.product.findMany({ where: { id: { in: ids } }, select: { id: true, colors: true } }),
  ]);
  return Object.fromEntries(products.map((p) => [p.id, { colors: p.colors, addons: addons.get(p.id) ?? [] }]));
}

// Update Order
export async function updateOrder(data: z.infer<typeof updateOrderSchema>) {
  await requireStaff();
  after(() => processReturnOutbox().then(() => {}));
  try {
    const order = updateOrderSchema.parse(data);

    // جلب بيانات الطلب الحالية (للتحقق من معرّف التوصيل والحالة)
    const existingOrder = await prisma.order.findUnique({
      where: { id: order.id },
      select: {
        fullName: true,
        phoneNumber: true,
        governorate: true,
        quantity: true,
        totalPrice: true,
        notes: true,
        address: true,
        orderitems: {
          select: { name: true, selectedColor: true },
        },
      },
    });

    const removedIds = order.removedProductIds ?? [];
    const additions = order.addedOrderItems ?? [];

    // بيانات العناصر بعد التعديل — تُستخدم لاحقاً في إرسال التوصيل والواتساب
    let freshItems: { name: string; selectedColor: string | null; qty: number; addons?: { name: string; qty: number }[] }[] =
      existingOrder?.orderitems?.map((i) => ({ ...i, qty: 0 })) ?? [];
    let freshQuantity = existingOrder?.quantity ?? 0;
    let freshTotalPrice = Number(order.totalPrice);
    let changedShippedOrder = false;
    let enteringPending = false;

    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${order.id}::uuid FOR UPDATE`;
      const locked = await tx.order.findUniqueOrThrow({ where: { id: order.id }, include: { orderitems: true } });
      if (await tx.wholesaleOrder.findUnique({ where: { orderId: order.id }, select: { orderId: true } }))
        throw new Error("هذا بيع جملة — عدّله أو احذفه من صفحة الجملة");
      // الإضافات جزء من قيمة الطلب — قبل التعديل (لحساب الخصم) وبعده (حذف منتج يحذف إضافاته).
      const addonsBefore = await orderAddonsRevenue(tx, order.id);
      const existingItems = new Map(locked.orderitems.map(item => [item.productId, item]));
      const addedIds = new Set(additions.map(item => item.productId));
      if (addedIds.size !== additions.length || [...addedIds].some(id => existingItems.has(id) || removedIds.includes(id))) {
        throw new Error("أحد المنتجات مضاف إلى الطلب بالفعل. أعد فتح الطلب لتعديل كميته.");
      }
      if (addedIds.size) {
        // Lock in product order before inserting items or reallocating dispatch stock.
        const ids = [...new Set([...existingItems.keys(), ...addedIds])];
        await tx.$queryRaw`SELECT id FROM "Product"
          WHERE id IN (${Prisma.join(ids.map(id => Prisma.sql`${id}::uuid`))})
          ORDER BY id FOR UPDATE`;
        const products = await tx.product.findMany({
          where: { ...EXCLUDE_INTERNAL_PRODUCTS, id: { in: [...addedIds] } },
          select: { id: true, name: true, slug: true, images: true, price: true, costPrice: true,
            shippingPrice: true, offers: true, colors: true },
        });
        const byId = new Map(products.map(product => [product.id, product]));
        const newItems = additions.map(({ productId, qty, selectedColor }) => {
          const product = byId.get(productId);
          if (!product) throw new Error("أحد المنتجات المختارة لم يعد متاحاً.");
          if (qty > 0 && product.colors.length && (!selectedColor || !product.colors.includes(selectedColor))) {
            throw new Error(`اختر لوناً متاحاً للمنتج «${product.name}».`);
          }
          return {
            orderId: order.id, productId, qty, name: product.name, slug: product.slug,
            image: product.images[0] || "/placeholder.jpg",
            price: product.price, costPrice: product.costPrice, shippingPrice: product.shippingPrice,
            selectedColor: qty > 0 && product.colors.length ? selectedColor : null, offersSnapshot: product.offers,
            lineTotal: computeLineTotal({ quantity: qty, unitPrice: Number(product.price), offers: product.offers }),
          };
        });
        await tx.orderItem.createMany({ data: newItems });
      }
      // Orders already with the courier can still be edited (a customer drops a
      // product, a quantity or price changes); their stock allocation is redone below.
      const itemsChanged = additions.length > 0 || removedIds.length > 0 || !!order.orderItems?.some(item =>
        !removedIds.includes(item.productId) && existingItems.get(item.productId)?.qty !== item.qty);
      if (removedIds.length > 0) {
        await tx.orderItem.deleteMany({
          where: { orderId: order.id, productId: { in: removedIds } },
        });
      }

      // Update each OrderItem qty if provided
      if (order.orderItems && order.orderItems.length > 0) {
        for (const item of order.orderItems) {
          if (removedIds.includes(item.productId)) continue;
          const existing = existingItems.get(item.productId);
          if (!existing) throw new Error("تغيّرت أصناف الطلب. أعد فتحه قبل حفظ التعديل.");
          if (existing.qty === item.qty) continue;
          // بند «إضافات فقط» سُجّل بلا لون: إعادة المنتج نفسه تتطلب اختيار لونه.
          let selectedColor = existing.selectedColor;
          if (existing.qty === 0 && item.qty > 0 && !selectedColor) {
            const product = await tx.product.findUnique({ where: { id: item.productId }, select: { colors: true } });
            if (product?.colors.length) {
              if (!item.selectedColor || !product.colors.includes(item.selectedColor))
                throw new Error(`اختر لوناً متاحاً للمنتج «${existing.name}».`);
              selectedColor = item.selectedColor;
            }
          }
          await tx.orderItem.update({
            where: {
              orderId_productId: {
                orderId: order.id,
                productId: item.productId,
              },
            },
            data: { qty: item.qty, selectedColor, lineTotal: computeLineTotal({ quantity: item.qty, unitPrice: Number(existing.price), offers: existing.offersSnapshot }) },
          });
        }
      }

      const addonsChanged = await applyOrderAddonEdits(tx, order.id, order.addonUpdates, order.addonAdds);

      // Recalculate total quantity from updated items
      const updatedItems = await tx.orderItem.findMany({
        where: { orderId: order.id },
      });

      // حارس ضد التزامن: لو أفرغ الحذف الطلب رغم الفحص السابق، تراجع عن كل شيء
      if (removedIds.length > 0 && updatedItems.length === 0) {
        throw new Error("لا يمكن حذف كل المنتجات من الطلب");
      }

      const newQuantity = updatedItems.reduce((sum, i) => sum + i.qty, 0);
      if (newQuantity > 2147483647) throw new Error("إجمالي الكمية أكبر من الحد المسموح.");
      const subtotal = (items: typeof updatedItems) =>
        items.reduce((sum, item) => sum + Number(item.lineTotal ?? Number(item.price) * item.qty), 0);
      const addonsAfter = await orderAddonsRevenue(tx, order.id);
      const gross = subtotal(updatedItems) + addonsAfter + Number(order.shippingPrice);
      if (order.recalculateTotal) {
        const discount = subtotal(locked.orderitems) + addonsBefore + Number(locked.shippingPrice) - Number(locked.totalPrice);
        freshTotalPrice = Math.max(0, Math.round((gross - discount) * 100) / 100);
      }
      if (itemsChanged) await reallocateDispatchedOrder(tx, order.id);
      changedShippedOrder = !!locked.deliveryTrackingId && locked.status !== "home" &&
        (itemsChanged || addonsChanged || Number(locked.totalPrice) !== freshTotalPrice);
      const itemAddons = await tx.orderItemAddon.findMany({ where: { orderId: order.id }, select: { productId: true, name: true, qty: true } });
      const emptyLine = updatedItems.find((i) => isAddonsOnly(i) && !itemAddons.some((a) => a.productId === i.productId));
      if (emptyLine) throw new Error(`«${emptyLine.name}» بلا قطع ولا إضافات. اختر إضافة أو أعد كمية المنتج أو احذفه.`);
      freshItems = updatedItems.map((i) => ({
        name: i.name,
        selectedColor: i.selectedColor,
        qty: i.qty,
        addons: itemAddons.filter((a) => a.productId === i.productId),
      }));
      freshQuantity = newQuantity;

      enteringPending = order.status === "pending" && locked.status !== "pending";

      await tx.order.update({
        where: { id: order.id },
        data: {
          fullName: order.fullName,
          phoneNumber: order.phoneNumber,
          governorate: order.governorate,
          address: order.address,
          quantity: newQuantity,
          totalPrice: freshTotalPrice,
          manualDiscount: gross - freshTotalPrice,
          shippingPrice: order.shippingPrice,
          notes: order.notes,
          actualShippingCost: order.actualShippingCost,
          ...(order.deliveryTrackingId !== undefined && {
            deliveryTrackingId: order.deliveryTrackingId || null,
          }),
          ...(enteringPending && {
            deliveryTrackingId: null,
            deliverySentAt: null,
          }),
        },
      });
      await transitionOrder(tx, order.id, order.status, "admin-edit");
    }, { timeout: 15000 });

    // ── إرسال تلقائي لشركة التوصيل عند الانتقال إلى "pending" ──
    if (enteringPending) {
      const input = buildDeliveryInput({
        id: order.id,
        fullName: order.fullName ?? existingOrder?.fullName,
        phoneNumber: order.phoneNumber ?? existingOrder?.phoneNumber,
        governorate: order.governorate ?? existingOrder?.governorate,
        address: order.address ?? existingOrder?.address,
        quantity: freshQuantity,
        totalPrice: freshTotalPrice,
        notes: order.notes ?? existingOrder?.notes,
        orderitems: freshItems,
      });

      const result = await getDeliveryProvider().sendOrder(input);
      if (result.success && result.trackingId) {
        await prisma.order.update({
          where: { id: order.id },
          data: {
            deliveryTrackingId: result.trackingId,
            deliverySentAt: new Date(),
          },
        });
      }
    }

    revalidatePath("/admin/orders");
    return {
      success: true,
      // Modon has no edit API: the shipment there keeps the old price/items.
      message: changedShippedOrder
        ? "تم تحديث الطلب في المتجر. الطلب مرسل لشركة التوصيل مسبقاً، فعدّل السعر والمنتجات لديهم أيضاً."
        : "تم تحديث الطلب",
    };
  } catch (error) {
    if (error instanceof Error && /\p{Script=Arabic}/u.test(error.message)) return { success: false, message: error.message };
    const { success, formError } = formatError(error);
    return { success, message: formError || "تعذّر حفظ التعديل، حاول مرة أخرى" };
  }
}

// Bulk Update Order Status
export async function bulkUpdateOrderStatus(ids: string[], status: string) {
  await requireStaff();
  after(() => processReturnOutbox().then(() => {}));
  try {
    // ── أولاً: حدّث الحالة في قاعدة البيانات لجميع الطلبات ──
    ids = [...new Set(ids)];
    await prisma.$transaction(async tx => {
      for (const id of ids.sort()) await transitionOrder(tx, id, status, "admin-bulk");
    }, { timeout: 60000 });

    // ── ثانياً: إن كانت الحالة الجديدة "pending" → أرسل لمدن ──
    let modonSent = 0;
    let modonFailed = 0;

    if (status === "pending") {
      // مسح بيانات التوصيل القديمة لإعادة الإرسال دائماً


      const ordersToSend = await prisma.order.findMany({
        where: {
          id: { in: ids },
          deliveryTrackingId: null,
        },
        select: {
          id: true,
          fullName: true,
          phoneNumber: true,
          governorate: true,
          address: true,
          quantity: true,
          totalPrice: true,
          notes: true,
          orderitems: {
            select: { name: true, qty: true, selectedColor: true, addons: { select: { name: true, qty: true } } },
          },
        },
      });

      // ترتيب الطلبات حسب اسم المنتج الأول قبل الإرسال
      ordersToSend.sort((a, b) => {
        const nameA = a.orderitems?.[0]?.name ?? "";
        const nameB = b.orderitems?.[0]?.name ?? "";
        return nameA.localeCompare(nameB, "ar");
      });

      // إرسال بالتسلسل للحفاظ على الترتيب في نظام شركة التوصيل
      const provider = getDeliveryProvider();
      const results: { success: boolean }[] = [];
      for (const o of ordersToSend) {
        const result = await provider.sendOrder(buildDeliveryInput(o));
        if (result.success && result.trackingId) {
          await prisma.order.update({
            where: { id: o.id },
            data: {
              deliveryTrackingId: result.trackingId,
              deliverySentAt: new Date(),
            },
          });
          results.push({ success: true });
        } else {
          results.push({ success: false });
        }
      }

      modonSent = results.filter((r) => r.success).length;
      modonFailed = results.length - modonSent;
    }

    revalidatePath("/admin/orders");

    const baseMsg = `تم تحديث ${ids.length} طلب بنجاح.`;
    const modonMsg =
      status === "pending" && modonSent + modonFailed > 0
        ? ` التوصيل: ✅ ${modonSent} أُرسل، ❌ ${modonFailed} فشل.`
        : "";

    return {
      success: true,
      message: baseMsg + modonMsg,
      modonSent,
      modonFailed,
    };
  } catch (error) {
    const { success, formError } = formatError(error);
    return { success, message: formError };
  }
}

// إعادة إرسال طلب واحد لمدن يدوياً (للطلبات التي فشل إرسالها)
export async function resendOrderToModon(orderId: string) {
  await requireStaff();
  try {
    const order = await prisma.order.findUnique({
      where: { id: orderId },
      select: {
        id: true,
        fullName: true,
        phoneNumber: true,
        governorate: true,
        address: true,
        quantity: true,
        totalPrice: true,
        notes: true,
        deliveryTrackingId: true,
        status: true,
        orderitems: {
          select: { name: true, qty: true, selectedColor: true, addons: { select: { name: true, qty: true } } },
        },
      },
    });

    if (!order) return { success: false, message: "الطلب غير موجود" };
    if (order.deliveryTrackingId)
      return { success: false, message: "الطلب مُرسل لشركة التوصيل مسبقاً" };

    const result = await getDeliveryProvider().sendOrder(
      buildDeliveryInput(order),
    );

    if (result.success && result.trackingId) {
      await prisma.order.update({
        where: { id: orderId },
        data: {
          deliveryTrackingId: result.trackingId,
          deliverySentAt: new Date(),
        },
      });
      revalidatePath("/admin/orders");
      return { success: true, message: "✅ تم الإرسال لشركة التوصيل بنجاح" };
    }

    const errorMsg = result.error || "خطأ غير معروف في البيانات المدخلة";
    return {
      success: false,
      message: `❌ التوصيل: ${errorMsg}`,
    };
  } catch (error) {
    const { success, formError } = formatError(error);
    return { success, message: formError };
  }
}

// Count Orders By Date Range And Status (preview before bulk update)
export async function countOrdersByDateAndStatus({
  from,
  to,
  fromStatus,
}: {
  from: Date;
  to: Date;
  fromStatus: string;
}) {
  await requireStaff();
  const toLocalMidnight = (d: Date, endOfDay: boolean) => {
    const iso = d.toISOString().split("T")[0];
    const [y, m, day] = iso.split("-").map(Number);
    if (endOfDay) return new Date(Date.UTC(y, m - 1, day, 20, 59, 59, 999));
    return new Date(Date.UTC(y, m - 1, day - 1, 21, 0, 0, 0));
  };
  const startDate = toLocalMidnight(new Date(from), false);
  const endDate = toLocalMidnight(new Date(to), true);

  const count = await prisma.order.count({
    where: {
      status: fromStatus,
      createdAt: { gte: startDate, lte: endDate },
    },
  });
  return count;
}

// Bulk Update Order Status By Date Range
export async function bulkUpdateOrderStatusByDateRange({
  from,
  to,
  fromStatus,
  toStatus,
}: {
  from: Date;
  to: Date;
  fromStatus: string;
  toStatus: string;
}) {
  await requireStaff();
  try {
    // Parse date string as local Iraq time (UTC+3)
    const toLocalMidnight = (d: Date, endOfDay: boolean) => {
      const iso = d.toISOString().split("T")[0]; // "YYYY-MM-DD"
      const [y, m, day] = iso.split("-").map(Number);
      // Iraq is UTC+3, so midnight local = 21:00 previous day UTC
      // end of day local = 20:59:59 UTC same day
      if (endOfDay) {
        return new Date(Date.UTC(y, m - 1, day, 20, 59, 59, 999)); // 23:59:59 Iraq
      }
      return new Date(Date.UTC(y, m - 1, day - 1, 21, 0, 0, 0)); // 00:00:00 Iraq
    };

    const startDate = toLocalMidnight(new Date(from), false);
    const endDate = toLocalMidnight(new Date(to), true);

    const selected = await prisma.order.findMany({ where: { status: fromStatus, createdAt: { gte: startDate, lte: endDate } }, select: { id: true } });
    const result = await bulkUpdateOrderStatus(selected.map(o => o.id), toStatus);
    if (!result.success) throw new Error(result.message);

    revalidatePath("/admin/orders");
    return { success: true, count: selected.length };
  } catch (error) {
    const { success, formError } = formatError(error);
    return { success, message: formError, count: 0 };
  }
}

// Update Order To Paid


// Update order to delivered
export async function deliverOrder(orderId: string) {
  await requireStaff();
  try {
    const order = await prisma.order.findFirst({
      where: {
        id: orderId,
      },
    });

    if (!order) throw new Error("Order not found");

    await setOrderStatus(orderId, "completed", "admin-deliver");

    revalidatePath(`/order/${orderId}`);
    return {
      success: true,
      message: "Order has been marked delivered",
    };
  } catch (error) {
    const { formError } = formatError(error);
    return { success: false, message: formError };
  }
}

type SalesDataType = {
  month: string;
  totalSales: number;
}[];

// Get sales data and order statistics
export async function getOrderSummery() {
  await requireAdministrator();
  const now = new Date();
  const currentMonthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const previousMonthStart = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const previousMonthEnd = new Date(now.getFullYear(), now.getMonth(), 0);

  // Get monthly sales
  const salesDataRaw = await prisma.$queryRaw<
    Array<{ month: string; totalSales: Prisma.Decimal }>
  >`SELECT to_char("createdAt", 'MM/YY') as "month", sum("totalPrice") as "totalSales" FROM "Order" WHERE status IN ('completed', 'completedAccountant') GROUP BY to_char("createdAt", 'MM/YY') ORDER BY min("createdAt")`;

  const salesData: SalesDataType = salesDataRaw.map((item) => ({
    month: item.month,
    totalSales: Number(item.totalSales),
  }));

  // Get daily sales (last 30 days)
  const thirtyDaysAgo = new Date(now);
  thirtyDaysAgo.setDate(now.getDate() - 29);
  const dailySalesDataRaw = await prisma.$queryRaw<
    Array<{ day: string; totalSales: Prisma.Decimal }>
  >`SELECT to_char("createdAt", 'DD/MM') as "day", sum("totalPrice") as "totalSales" FROM "Order" WHERE status IN ('completed', 'completedAccountant') AND "createdAt" >= ${thirtyDaysAgo} GROUP BY to_char("createdAt", 'DD/MM'), date_trunc('day', "createdAt") ORDER BY min("createdAt")`;

  const dailySalesData = dailySalesDataRaw.map((item) => ({
    month: item.day,
    totalSales: Number(item.totalSales),
  }));

  const latestOrders = await prisma.order.findMany({
    orderBy: { createdAt: "desc" },
    take: 6,
  });

  const [profitStats, expenses] = await Promise.all([
    getOrderProfitStats({ from: currentMonthStart, to: now }),
    getExpenseStatsForPeriod(currentMonthStart, now),
  ]);
  const totalProfit = profitStats.productStats.reduce((sum, product) => sum + product.totalProfit, 0) - expenses.totalOverheadCost;

  // --- Real Stats Calculation ---

  // Helper to get count for a range
  const getCount = async (model: any, start: Date, end?: Date) => {
    return await model.count({
      where: {
        createdAt: {
          gte: start,
          ...(end ? { lte: end } : {}),
        },
      },
    });
  };

  // Helper to get sum for a range (Sales)
  const getSalesSum = async (start: Date, end?: Date) => {
    const result = await prisma.order.aggregate({
      _sum: { totalPrice: true },
      where: {
        status: { in: REVENUE_STATUSES },
        createdAt: {
          gte: start,
          ...(end ? { lte: end } : {}),
        },
      },
    });
    return Number(result._sum.totalPrice || 0);
  };

  // 1. Orders
  const currentMonthOrders = await getCount(prisma.order, currentMonthStart);
  const prevMonthOrders = await getCount(
    prisma.order,
    previousMonthStart,
    previousMonthEnd,
  );
  const ordersChange =
    prevMonthOrders === 0
      ? currentMonthOrders * 100
      : ((currentMonthOrders - prevMonthOrders) / prevMonthOrders) * 100;

  // 2. Users
  const currentMonthUsers = await getCount(prisma.user, currentMonthStart);
  const prevMonthUsers = await getCount(
    prisma.user,
    previousMonthStart,
    previousMonthEnd,
  );
  const usersChange =
    prevMonthUsers === 0
      ? currentMonthUsers * 100
      : ((currentMonthUsers - prevMonthUsers) / prevMonthUsers) * 100;

  // 3. Products
  const currentMonthProducts = await getCount(
    prisma.product,
    currentMonthStart,
  );
  const prevMonthProducts = await getCount(
    prisma.product,
    previousMonthStart,
    previousMonthEnd,
  );
  const productsChange =
    prevMonthProducts === 0
      ? currentMonthProducts * 100
      : ((currentMonthProducts - prevMonthProducts) / prevMonthProducts) * 100;

  // 4. Revenue (Sales)
  const currentMonthRevenue = await getSalesSum(currentMonthStart);
  const prevMonthRevenue = await getSalesSum(
    previousMonthStart,
    previousMonthEnd,
  );
  const revenueChange =
    prevMonthRevenue === 0
      ? currentMonthRevenue * 100
      : ((currentMonthRevenue - prevMonthRevenue) / prevMonthRevenue) * 100;

  return {
    ordersCount: currentMonthOrders,
    productsCount: currentMonthProducts,
    usersCount: currentMonthUsers,
    totalSales: currentMonthRevenue,
    totalProfit,
    salesData,
    dailySalesData,
    latestOrders,
    statsChange: {
      orders: Math.round(ordersChange),
      users: Math.round(usersChange),
      products: Math.round(productsChange),
      revenue: Math.round(revenueChange),
    },
  };
}

// Get Order Profit Stats
export async function getOrderProfitStats({
  from,
  to,
}: {
  from: Date;
  to: Date;
}) {
  await requireAdministrator();
  // Iraq is UTC+3: midnight local = 21:00 prev day UTC, end of day = 20:59:59 UTC
  const toIraqDay = (d: Date, endOfDay: boolean) => {
    const iso = new Date(d).toISOString().split("T")[0];
    const [y, m, day] = iso.split("-").map(Number);
    if (endOfDay) return new Date(Date.UTC(y, m - 1, day, 20, 59, 59, 999));
    return new Date(Date.UTC(y, m - 1, day - 1, 21, 0, 0, 0));
  };
  const startDate = toIraqDay(from, false);
  const endDate = toIraqDay(to, true);

  const [orders, returnedOrders] = await Promise.all([
    prisma.order.findMany({
      where: {
        createdAt: { gte: startDate, lte: endDate },
        // Revenue only — `pending` is excluded here on purpose (goods shipped but
        // cash not collected). Inventory consumption uses the wider list.
        status: { in: REVENUE_STATUSES },
      },
      select: {
        id: true,
        createdAt: true,
        totalPrice: true,
        manualDiscount: true,
        shippingPrice: true,
        actualShippingCost: true,
        governorate: true,
        orderitems: {
          select: {
            productId: true,
            name: true,
            qty: true,
            price: true,
            costPrice: true,
            costTotal: true,
            lineTotal: true,
            shippingPrice: true,
            addons: { select: { name: true, price: true, costPrice: true, qty: true } },
          },
        },
        // بيع جملة؟ (صف منفصل، بلا إعلانات، ومدفوعاته للذمم)
        wholesale: { select: { payments: { select: { amount: true } } } },
      },
    }),
    prisma.order.findMany({
      where: {
        createdAt: { gte: startDate, lte: endDate },
        status: { in: ["returned", "returnReceived"] },
      },
      select: {
        orderitems: {
          select: { productId: true, qty: true },
        },
      },
    }),
  ]);

  // Build returned qty map per product
  const returnedQtyMap = new Map<string, number>();
  for (const order of returnedOrders) {
    for (const item of order.orderitems) {
      returnedQtyMap.set(
        item.productId,
        (returnedQtyMap.get(item.productId) ?? 0) + item.qty,
      );
    }
  }

  // FEFO cost layer: for products that have batches, the cost of goods sold is
  // derived from batches (earliest-expiry first) instead of the frozen snapshot.
  // Only sales created on/after a product's first batch use FEFO; older sales
  // keep their snapshot cost so historical numbers never change.
  const productIdsInRange = Array.from(
    new Set(orders.flatMap((o) => o.orderitems.map((i) => i.productId))),
  );
  const fefoContexts = await buildFefoContexts(productIdsInRange);
  const fefoActive = fefoContexts.size > 0;
  let fefoFallbackQty = 0;

  const statsMap = new Map<
    string,
    {
      productId: string;
      name: string;
      totalQty: number;
      totalRevenue: number;
      totalCost: number;
      totalProfit: number;
      orderCount: number;
      returnedQty: number;
      channel: "retail" | "wholesale";
    }
  >();
  // ملخص الجملة: لا يدخل في عدّ الطلبات وتكلفة التوصيل حسب المحافظة ولا في الإعلانات.
  const wholesaleSummary = { orders: 0, revenue: 0, cost: 0, profit: 0, receivable: 0 };

  let totalGrossRevenue = 0; // sum(Order.totalPrice)
  let totalActualShippingCost = 0; // sum(Order.actualShippingCost)
  let baghdadOrderCount = 0;
  let othersOrderCount = 0;
  let baghdadActualShippingCost = 0;
  let othersActualShippingCost = 0;

  // Orders whose totalPrice disagrees with their own line items. The profit page
  // treats totalPrice as the source of truth (it is what was actually collected)
  // and spreads it across the items, so a mismatch silently distorts that
  // product's per-unit selling price — and usually means the recorded quantity
  // is wrong, which understates cost and leaves stock over-counted.
  const inconsistentOrders: {
    id: string;
    date: string;
    expected: number;
    actual: number;
    diff: number;
    items: string;
  }[] = [];

  // Per-day buckets for the dashboard chart, keyed by Iraq-local calendar day.
  const dailyMap = new Map<
    string,
    { revenue: number; profit: number; orders: number }
  >();
  const iraqDayKey = (d: Date) =>
    new Date(new Date(d).getTime() + 3 * 60 * 60 * 1000)
      .toISOString()
      .slice(0, 10);

  for (const order of orders) {
    const orderItems = order.orderitems;
    const isBaghdad = order.governorate === "Baghdad";
    const actualShipping = Number(order.actualShippingCost);
    const channel = order.wholesale ? "wholesale" as const : "retail" as const;
    let orderProfit = 0;

    if (channel === "wholesale") {
      wholesaleSummary.orders++;
      const paid = order.wholesale!.payments.reduce((s, p) => s + Number(p.amount), 0);
      wholesaleSummary.receivable += Math.max(0, Number(order.totalPrice) - paid);
    } else if (isBaghdad) {
      baghdadOrderCount++;
      baghdadActualShippingCost += actualShipping;
    } else {
      othersOrderCount++;
      othersActualShippingCost += actualShipping;
    }

    totalGrossRevenue += Number(order.totalPrice);
    totalActualShippingCost += actualShipping;

    // Net product revenue = what was collected - actual delivery cost paid to courier
    // This is the "true" revenue: product price + shipping margin (positive or negative)
    const orderNetRevenue = Number(order.totalPrice) - actualShipping;

    // Distribute proportionally among items (handles multi-product + bundle discounts)
    // قيمة البند = سعر المنتج (بعد العروض) + إضافاته — الإضافات تُنسب لمنتجها.
    const rawItemsTotal = orderItems.reduce((sum, i) => sum + itemRawValue(i), 0);

    // Flag orders that do not add up. Tolerance is 1 IQD (values are stored in
    // thousands), which is well below any real rounding.
    const expectedTotal = rawItemsTotal + Number(order.shippingPrice) - Number(order.manualDiscount);
    const totalDiff = Number(order.totalPrice) - expectedTotal;
    if (Math.abs(totalDiff) > 0.001) {
      inconsistentOrders.push({
        id: order.id,
        date: iraqDayKey(order.createdAt),
        expected: expectedTotal,
        actual: Number(order.totalPrice),
        diff: totalDiff,
        items: orderLinesText(orderItems),
      });
    }

    for (const item of orderItems) {
      const { collected, delivery } = itemMoney(order, orderItems, item);
      const revenue = collected - delivery;

      // Default to the frozen snapshot cost; override with FEFO when available.
      let cost = Number(item.costTotal ?? Number(item.costPrice) * item.qty);
      const ctx = fefoContexts.get(item.productId);
      if (item.costTotal === null && ctx && new Date(order.createdAt) >= ctx.fefoStart) {
        const key = saleKey(order.id, item.productId);
        const fefoCost = ctx.saleCost.get(key);
        if (fefoCost !== undefined) {
          cost = fefoCost;
          fefoFallbackQty += ctx.saleFallbackQty.get(key) ?? 0;
        }
      }

      // كلفة الإضافات (لقطة وقت الطلب) فوق كلفة المنتج.
      cost += addonsTotals(item.addons).cost;

      const profit = revenue - cost;
      orderProfit += profit;
      if (channel === "wholesale") {
        wholesaleSummary.revenue += revenue;
        wholesaleSummary.cost += cost;
        wholesaleSummary.profit += profit;
      }

      // الجملة صف مستقل لكل منتج حتى لا تُخفِّف كلفة الإعلان للقطعة في صف المفرد.
      const statKey = channel === "wholesale" ? `${item.productId}:wholesale` : item.productId;
      if (statsMap.has(statKey)) {
        const stats = statsMap.get(statKey)!;
        stats.totalQty += item.qty;
        stats.totalRevenue += revenue;
        stats.totalCost += cost;
        stats.totalProfit += profit;
        // «إضافات فقط» ربحها يُحسب لكنها ليست طلباً للمنتج (كلفة الإعلان لكل طلب).
        if (item.qty > 0) stats.orderCount += 1;
      } else {
        statsMap.set(statKey, {
          productId: item.productId,
          name: item.name,
          totalQty: item.qty,
          totalRevenue: revenue,
          totalCost: cost,
          totalProfit: profit,
          orderCount: item.qty > 0 ? 1 : 0,
          returnedQty: 0,
          channel,
        });
      }
    }

    const dayKey = iraqDayKey(order.createdAt);
    const bucket = dailyMap.get(dayKey) ?? { revenue: 0, profit: 0, orders: 0 };
    bucket.revenue += orderNetRevenue;
    bucket.profit += orderProfit;
    bucket.orders += 1;
    dailyMap.set(dayKey, bucket);
  }

  // Attach returned qty to each product stat
  for (const [productId, returnedQty] of returnedQtyMap) {
    const stat = statsMap.get(productId);
    if (stat) {
      stat.returnedQty = returnedQty;
    } else {
      // Product had returns but no completed sales in range — include it
      statsMap.set(productId, {
        productId,
        name: "",
        totalQty: 0,
        totalRevenue: 0,
        totalCost: 0,
        totalProfit: 0,
        orderCount: 0,
        returnedQty,
        channel: "retail",
      });
    }
  }

  const productStats = Array.from(statsMap.values()).sort(
    (a, b) => b.totalProfit - a.totalProfit,
  );

  // كل الطلبات المكتملة (مفرد + جملة) — يطابق الربح الكلي في «متوسط الربح لكل طلب».
  // متوسط قيمة الطلب للمفرد فقط: صفقة جملة واحدة كانت ستضخّمه.
  const retailOrderCount = baghdadOrderCount + othersOrderCount;
  const totalOrderCount = retailOrderCount + wholesaleSummary.orders;
  const retailGrossRevenue = totalGrossRevenue - orders.filter((o) => o.wholesale).reduce((s, o) => s + Number(o.totalPrice), 0);
  const avgOrderValue =
    retailOrderCount > 0 ? retailGrossRevenue / retailOrderCount : 0;

  // Walk every calendar day in the range so the chart has no gaps — days with no
  // orders must render as zero, not be skipped (which would distort the x-axis).
  const dailySeries: {
    date: string;
    revenue: number;
    profit: number;
    orders: number;
  }[] = [];
  const cursor = new Date(startDate.getTime() + 3 * 60 * 60 * 1000);
  const lastDay = new Date(endDate.getTime() + 3 * 60 * 60 * 1000);
  // Guard against a pathological range producing an unbounded loop.
  for (let i = 0; i < 400 && cursor <= lastDay; i++) {
    const key = cursor.toISOString().slice(0, 10);
    const bucket = dailyMap.get(key);
    dailySeries.push({
      date: key,
      revenue: bucket?.revenue ?? 0,
      profit: bucket?.profit ?? 0,
      orders: bucket?.orders ?? 0,
    });
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }

  return {
    productStats,
    dailySeries,
    inconsistentOrders,
    fefoActive,
    fefoFallbackQty,
    orderSummary: {
      totalOrderCount,
      baghdadOrderCount,
      othersOrderCount,
      avgOrderValue,
      totalGrossRevenue,
      totalActualShippingCost,
      baghdadActualShippingCost,
      othersActualShippingCost,
    },
    wholesaleSummary,
  };
}

// ── مزامنة حالات طلبات مدن ──
export async function syncModonOrders() {
  await requireStaff();
  after(() => processReturnOutbox().then(() => {}));
  return syncModonOrdersInternal();
}

// Import Orders from Excel
export async function importOrders(data: any[]) {
  try {
    if (!data || data.length === 0) {
      return { success: false, message: "No data found in file" };
    }

    const session = await auth();
    const userId = session?.user?.id;

    // Governorate Mapping (Arabic -> English Keys)
    const governorateMap: { [key: string]: string } = {
      بغداد: "Baghdad",
      البصرة: "Basra",
      نينوى: "Nineveh",
      الموصل: "Nineveh",
      أربيل: "Erbil",
      اربيل: "Erbil",
      كركوك: "Kirkuk",
      السليمانية: "Sulaymaniyah",
      ديالى: "Diyala",
      بابل: "Babylon",
      الحلة: "Babylon",
      الأنبار: "Anbar",
      الانبار: "Anbar",
      "ذي قار": "Dhi Qar",
      الناصرية: "Dhi Qar",
      كربلاء: "Karbala",
      النجف: "Najaf",
      واسط: "Wasit",
      الكوت: "Wasit",
      القادسية: "Qadisiyah",
      الديوانية: "Qadisiyah",
      ميسان: "Maysan",
      العمارة: "Maysan",
      المثنى: "Muthanna",
      السماوة: "Muthanna",
      "صلاح الدين": "Saladin",
      دهوك: "Dohuk",
    };

    let successCount = 0;

    // Process each row
    for (const row of data) {
      // 1. Extract & Map Data
      const fullName = row["اسم الزبون"] || "Unknown";
      const phoneNumber = row["رقم الزبون"] || row["رقم الهاتف"] || "";
      const govArabic = row["المحافظة"] || "";
      const governorate = governorateMap[govArabic] || govArabic || "Baghdad"; // Fallback
      const address = row["اقرب نقطة دالة"] || "";
      const notes = row["الملاحظات"] || "";
      const totalPrice = Number(row["السعر مع التوصيل"]) / 1000 || 0;
      const qty = Number(row["عدد القطع"]) || 1;
      const productName = row["اسم المنتج"] || "";

      // 2. Find Product (Best Effort)
      let product = null;
      if (productName) {
        // Try exact match first
        product = await prisma.product.findFirst({
          where: { name: { equals: productName, mode: "insensitive" } },
        });

        // Try contains if not found (take the first one)
        if (!product) {
          const firstPart = productName.split(",")[0].trim();
          if (firstPart) {
            product = await prisma.product.findFirst({
              where: { name: { contains: firstPart, mode: "insensitive" } },
            });
          }
        }
      }

      if (product) {
        // Calculate price from DB if not provided or to match user request "fetch price"
        // If "السعر مع التوصيل" in Excel is roughly (price * qty), we might prefer DB for accuracy.
        // Assuming "add product price to the table" means use the DB price.

        const itemPrice = Number(product.price);
        const shipping = Number(product.shippingPrice);
        // If totalPrice from Excel is 0, use calculated.
        // Or just overwrite? The user said "fetch the price ... and add it".
        // I'll prefer the calculated price to ensure it matches the product in DB.
        const calculatedTotalPrice = computeOrderPricing({
          quantity: qty,
          unitPrice: itemPrice,
          shippingPrice: shipping,
          offers: product.offers,
        }).totalPrice;

        const finalTotalPrice =
          totalPrice > 0 ? totalPrice : calculatedTotalPrice;

        await prisma.$transaction(async (tx) => {
          // Create Order
          const order = await tx.order.create({
            data: {
              userId: userId,
              fullName,
              phoneNumber: String(phoneNumber),
              governorate,
              address,
              notes,
              totalPrice: finalTotalPrice,
              shippingPrice: shipping,
              status: "home",
              quantity: qty,
              actualShippingCost: await getActualShippingCost(governorate),
            },
          });

          // Create Order Item
          await tx.orderItem.create({
            data: {
              orderId: order.id,
              productId: product.id,
              slug: product.slug,
              name: product.name,
              price: product.price,
              costPrice: product.costPrice,
              qty: qty,
              image: product.images[0] || "",
              shippingPrice: product.shippingPrice,
            },
          });
        });
        successCount++;
      }
    }

    revalidatePath("/admin/orders");
    return { success: true, count: successCount, message: "Done" };
  } catch (error) {
    console.error("Import Error:", error);
    return { success: false, message: "Failed to process file" };
  }
}

// ── إحصائيات مدن ──
export async function getModonStats() {
  await requireStaff();
  const MODON_STATUSES = [
    "pending",
    "completed",
    "returned",
    "returnReceived",
    "rescheduled",
    "failed",
  ];

  // جلب طلباتنا التي أُرسلت لشركة التوصيل (لديها معرّف تتبّع)
  const [localOrders, priceDiffs, dailySent] = await Promise.all([
    prisma.order.findMany({
      where: { deliveryTrackingId: { not: null } },
      select: {
        id: true,
        deliveryTrackingId: true,
        status: true,
        fullName: true,
        phoneNumber: true,
        createdAt: true,
        deliverySentAt: true,
      },
    }),

    prisma.order.findMany({
      where: { status: "completed", deliveryCollectedPrice: { not: null } },
      select: { totalPrice: true, deliveryCollectedPrice: true },
    }),

    prisma.order.findMany({
      where: {
        deliverySentAt: {
          not: null,
          gte: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000),
        },
      },
      select: { deliverySentAt: true },
    }),
  ]);

  // مدن تتجاهل المعرّفات وتجلب الكل؛ برايم يستعلم بها (shipments-info).
  const remoteAll = await getDeliveryProvider().fetchRemoteOrders(
    localOrders.map((o) => String(o.deliveryTrackingId)),
  );
  // حساب الشركة قد يحمل تاريخاً أقدم من بدء النظام — لا نعدّه «مفقوداً من نظامنا».
  const firstLocalSend = localOrders.reduce<Date | null>((min, o) => {
    const t = o.deliverySentAt ?? o.createdAt;
    return !min || t < min ? t : min;
  }, null);
  const { inScope: remoteOrders, olderHistory } = splitRemoteByStart(remoteAll, firstLocalSend);

  // إحصائيات الحالات (فقط طلبات أُرسلت لشركة التوصيل)
  const counts: Record<string, number> = {};
  for (const s of MODON_STATUSES) counts[s] = 0;
  for (const o of localOrders) {
    if (counts[o.status] !== undefined) counts[o.status]++;
  }
  const totalSentToModon = localOrders.length;

  // مقارنة: طلباتنا ذات المعرّف vs طلبات شركة التوصيل
  const localQrIds = new Set(
    localOrders.map((o) => String(o.deliveryTrackingId)),
  );
  // كل الحساب (لا الفترة فقط) — طلب قديم أرسلناه يبقى موجوداً لدى الشركة
  const modonIds = new Set(remoteAll.map((o) => o.trackingId));

  // موجودة عندنا لكن مفقودة من شركة التوصيل
  const missingInModon = localOrders.filter(
    (o) => !modonIds.has(String(o.deliveryTrackingId)),
  );

  // موجودة لدى شركة التوصيل لكن مفقودة من نظامنا
  const missingInLocal = remoteOrders.filter(
    (o) => !localQrIds.has(o.trackingId),
  );

  // مقارنة الأسعار
  const priceStats = priceDiffs.reduce(
    (acc, o) => {
      const expected = Number(o.totalPrice);
      const collected = Number(o.deliveryCollectedPrice);
      acc.total++;
      if (collected < expected) {
        acc.less++;
        acc.lossAmount += expected - collected;
      } else if (collected > expected) {
        acc.more++;
        acc.gainAmount += collected - expected;
      } else acc.exact++;
      return acc;
    },
    { total: 0, exact: 0, less: 0, more: 0, lossAmount: 0, gainAmount: 0 },
  );

  // تجميع يومي
  const dailyMap: Record<string, number> = {};
  for (const o of dailySent) {
    const localDate = new Date(o.deliverySentAt!.getTime() + 3 * 60 * 60 * 1000);
    const day = localDate.toISOString().slice(0, 10);
    dailyMap[day] = (dailyMap[day] ?? 0) + 1;
  }
  const daily = Object.entries(dailyMap)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, count]) => ({ date, count }));

  return convertToPlainObject({
    counts,
    totalSentToModon,
    totalInModon: remoteOrders.length,
    olderHistory,
    firstLocalSend,
    missingInModon: missingInModon.map((o) => ({
      id: o.id,
      modonQrId: o.deliveryTrackingId,
      fullName: o.fullName,
      phoneNumber: o.phoneNumber,
      status: o.status,
      createdAt: o.createdAt,
    })),
    missingInLocal: missingInLocal.map((o) => ({
      modonId: o.trackingId,
      clientName: o.clientName ?? "-",
      phone: o.phone ?? "-",
      statusId: o.rawStatus,
    })),
    priceStats,
    daily,
  });
}
