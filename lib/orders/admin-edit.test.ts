import { prisma } from "@/db/prisma";
import { updateOrder } from "@/lib/actions/order.actions";
import { reallocateDispatchedOrder } from "./status-service";

jest.mock("@/db/prisma", () => ({ prisma: {
  order: { findUnique: jest.fn() },
  $transaction: jest.fn(),
} }));
jest.mock("@/auth", () => ({ auth: jest.fn() }));
jest.mock("@/lib/authorization", () => ({ requireStaff: jest.fn() }));
jest.mock("@/lib/orders/internal-operations", () => ({}));
jest.mock("@/lib/orders/message-outbox", () => ({}));
jest.mock("@/lib/actions/facebook.actions", () => ({}));
jest.mock("@/lib/actions/cart.actions", () => ({}));
jest.mock("@/lib/actions/expense.actions", () => ({}));
jest.mock("@/lib/delivery", () => ({}));
jest.mock("@/lib/whatsapp", () => ({}));
jest.mock("@/lib/utils", () => ({
  convertArabicToEnglishNumbers: (value: string) => value,
  formatNumberWithDecimal: (value: number) => value.toFixed(2),
}));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("next/server", () => ({ after: jest.fn() }));
jest.mock("./status-service", () => ({
  reallocateDispatchedOrder: jest.fn(),
  transitionOrder: jest.fn(),
}));

const orderId = "7c0ae9e9-1cf0-4444-8da2-472331ba2d6e";
const currentId = "38617b10-4466-47b9-9ab5-087b08e54035";
const productId = "d177c605-bbd0-48fc-8134-02b12a33a2bc";
const existing = { productId: currentId, qty: 1, price: 20, lineTotal: 20, name: "Existing" };
const product = {
  id: productId, name: "New product", slug: "new-product", images: [],
  price: 15, costPrice: 6, shippingPrice: 5, offers: "سعر القطعتين 25",
  colors: ["أسود", "أبيض"],
};
const input = {
  id: orderId, fullName: "زبون", phoneNumber: "07701234567", governorate: "Baghdad",
  address: "عنوان الزبون", status: "pending", quantity: 3, totalPrice: "48", shippingPrice: "3",
  actualShippingCost: "3", addedOrderItems: [{ productId, qty: 2, selectedColor: "أسود" }],
  recalculateTotal: true,
};

function orderWithCatalog() {
  const createMany = jest.fn();
  const tx = {
    $queryRaw: jest.fn(),
    order: {
      findUniqueOrThrow: jest.fn().mockResolvedValue({
        status: "pending", deliveryTrackingId: "shipment", orderitems: [existing],
        shippingPrice: 3, totalPrice: 21,
      }),
      update: jest.fn(),
    },
    orderItem: {
      createMany,
      findMany: jest.fn(() => [existing, ...((createMany.mock.calls[0]?.[0] as { data: object[] } | undefined)?.data ?? [])]),
    },
    product: { findMany: jest.fn().mockResolvedValue([product]) },
    orderItemAddon: { findMany: jest.fn().mockResolvedValue([]) },
    wholesaleOrder: { findUnique: jest.fn().mockResolvedValue(null) },
  };
  const runTransaction = prisma.$transaction as unknown as jest.Mock;
  runTransaction.mockImplementationOnce((work: (transaction: typeof tx) => Promise<unknown>) => work(tx));
  return tx;
}

it("adds a catalog line to the existing order using the live offer and preserving its shipping and discount", async () => {
  const tx = orderWithCatalog();
  expect(await updateOrder(input)).toMatchObject({ success: true, message: expect.stringContaining("شركة التوصيل") });
  expect(tx.orderItem.createMany).toHaveBeenCalledWith({ data: [expect.objectContaining({
    orderId, productId, qty: 2, selectedColor: "أسود", price: 15, costPrice: 6,
    offersSnapshot: product.offers, lineTotal: 25,
  })] });
  expect(tx.order.update).toHaveBeenCalledWith({ where: { id: orderId }, data: expect.objectContaining({
    quantity: 3, totalPrice: 46, shippingPrice: "3", manualDiscount: 2,
  }) });
  expect(reallocateDispatchedOrder).toHaveBeenCalledWith(tx, orderId);
});

it("rejects a product already in the order or a color removed from the catalog before writing", async () => {
  for (const item of [{ productId: currentId, selectedColor: "أسود" }, { productId, selectedColor: "أخضر" }]) {
    const tx = orderWithCatalog();
    expect(await updateOrder({ ...input, addedOrderItems: [{ ...item, qty: 1 }] })).toMatchObject({ success: false });
    expect(tx.orderItem.createMany).not.toHaveBeenCalled();
    expect(tx.order.update).not.toHaveBeenCalled();
  }
});
