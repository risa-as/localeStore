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

describe("add-ons in the order editor", () => {
  const rowId = "5a1f0c1e-5f0e-4c39-9a43-0d6e0b5f9a11";
  const addonId = "0b8f7a52-6c0e-4a57-8d5a-0f8c1de0c222";
  type Row = { id: string; productId: string; addonId: string | null; name: string; price: number; costPrice: number; qty: number };
  const base = { ...input, status: "home", addedOrderItems: [], quantity: 1, totalPrice: "0" };

  /** منتج بـ 27 مع باكيتين بـ 3.5 وتوصيل 5 = 39. */
  function orderWithAddons(rows: Row[], total = 39, qty = 1) {
    const item = { productId: currentId, qty, price: 27, lineTotal: 27 * qty, name: "كابسة", selectedColor: null };
    const tx = {
      $queryRaw: jest.fn(),
      order: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({ status: "home", orderitems: [{ ...item }], shippingPrice: 5, totalPrice: total }),
        update: jest.fn(),
      },
      orderItem: {
        update: jest.fn(({ data }: { data: object }) => Object.assign(item, data)),
        findMany: jest.fn(async () => [item]),
      },
      orderItemAddon: {
        findMany: jest.fn(async () => rows),
        update: jest.fn(({ where, data }: { where: { id: string }; data: object }) => Object.assign(rows.find(r => r.id === where.id)!, data)),
        delete: jest.fn(({ where }: { where: { id: string } }) => rows.splice(rows.findIndex(r => r.id === where.id), 1)),
        create: jest.fn(({ data }: { data: Row }) => rows.push(data)),
      },
      productAddon: { findMany: jest.fn().mockResolvedValue([{ id: addonId, name: "قفازات", price: 2, costPrice: 1, isActive: true }]) },
      product: { findUnique: jest.fn().mockResolvedValue({ colors: ["أسود", "أبيض"] }) },
      wholesaleOrder: { findUnique: jest.fn().mockResolvedValue(null) },
    };
    (prisma.$transaction as unknown as jest.Mock).mockImplementationOnce((work: (t: typeof tx) => Promise<unknown>) => work(tx));
    return { tx, item };
  }
  const packs = (qty = 2): Row => ({ id: rowId, productId: currentId, addonId: null, name: "باكيت", price: 3.5, costPrice: 3, qty });
  const saved = (tx: { order: { update: jest.Mock } }) => tx.order.update.mock.calls[0][0].data;
  const edit = (extra: object) => updateOrder({ ...base, shippingPrice: "5", ...extra } as Parameters<typeof updateOrder>[0]);

  it("changes the count, removes and adds, and follows the total", async () => {
    let { tx } = orderWithAddons([packs()]);
    expect(await edit({ addonUpdates: [{ id: rowId, qty: 4 }] })).toMatchObject({ success: true });
    expect(saved(tx).totalPrice).toBe(46);

    ({ tx } = orderWithAddons([packs()]));
    await edit({ addonUpdates: [{ id: rowId, qty: 0 }], addonAdds: [{ productId: currentId, addonId, qty: 3 }] });
    expect(saved(tx).totalPrice).toBe(38);
  });

  it("keeps a manual discount when the count changes", async () => {
    const { tx } = orderWithAddons([packs()], 36);
    await edit({ addonUpdates: [{ id: rowId, qty: 4 }] });
    expect(saved(tx)).toMatchObject({ totalPrice: 43, manualDiscount: 3 });
  });

  it("charges only add-ons and delivery for an add-ons-only order", async () => {
    const { tx, item } = orderWithAddons([packs()]);
    expect(await edit({ orderItems: [{ productId: currentId, qty: 0 }] })).toMatchObject({ success: true });
    expect(item).toMatchObject({ qty: 0, lineTotal: 0 });
    expect(saved(tx)).toMatchObject({ totalPrice: 12, quantity: 0 });
  });

  it("asks for a colour when the product is put back on an add-ons-only line", async () => {
    let { tx, item } = orderWithAddons([packs()], 12, 0);
    expect(await edit({ orderItems: [{ productId: currentId, qty: 1 }] })).toMatchObject({ success: false, message: expect.stringContaining("اختر لوناً") });
    expect(tx.order.update).not.toHaveBeenCalled();
    ({ tx, item } = orderWithAddons([packs()], 12, 0));
    expect(await edit({ orderItems: [{ productId: currentId, qty: 1, selectedColor: "أبيض" }] })).toMatchObject({ success: true });
    expect(item).toMatchObject({ qty: 1, selectedColor: "أبيض" });
    expect(saved(tx).totalPrice).toBe(39);
  });

  it("refuses a line with neither units nor add-ons, and a stale add-on row", async () => {
    const empty = orderWithAddons([]);
    expect(await edit({ orderItems: [{ productId: currentId, qty: 0 }] })).toMatchObject({ success: false, message: expect.stringContaining("بلا قطع ولا إضافات") });
    expect(empty.tx.order.update).not.toHaveBeenCalled();
    const stale = orderWithAddons([]);
    expect(await edit({ addonUpdates: [{ id: rowId, qty: 1 }] })).toMatchObject({ success: false, message: expect.stringContaining("أعد فتحه") });
    expect(stale.tx.order.update).not.toHaveBeenCalled();
  });
});
