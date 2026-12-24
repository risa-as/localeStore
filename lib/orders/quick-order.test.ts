const PID = "11111111-1111-4111-8111-111111111111";
const ADDON = "22222222-2222-4222-8222-222222222222";
const OTHER = "33333333-3333-4333-8333-333333333333";

type Row = { orderId: string; productId: string; addonId: string | null; name: string; price: number; costPrice: number; qty: number };
type SavedOrder = Record<string, unknown> & { id: string };
const db: { order: SavedOrder | null; items: Record<string, unknown>[]; addons: Row[] } = { order: null, items: [], addons: [] };
const product = { id: PID, slug: "p", name: "كابسة", price: 27, costPrice: 12, shippingPrice: 5, offers: "", colors: [], images: [], isArchived: false };
const catalog = [
  { id: ADDON, productId: PID, name: "باكيت شناطات", price: 3.5, costPrice: 3, isActive: true },
  { id: OTHER, productId: PID, name: "قفازات", price: 2, costPrice: 1, isActive: true },
];
const withItems = () => db.order && { ...db.order, orderitems: db.items.map(i => ({ ...i, addons: db.addons })) };

const tx = {
  $queryRaw: async () => [],
  product: { findMany: async () => [product] },
  productAddon: { findMany: async ({ where }: { where: { id: { in: string[] } } }) => catalog.filter(a => where.id.in.includes(a.id)) },
  shippingSettings: { upsert: async () => ({ baghdadCost: 4, othersCost: 5 }) },
  order: {
    findFirst: async () => withItems(),
    create: async ({ data }: { data: Record<string, unknown> }) => (db.order = { notes: null, ...data, id: "o1" }),
    update: async ({ data }: { data: Record<string, unknown> }) => (db.order = { ...db.order!, ...data }),
  },
  orderItem: {
    update: async ({ data }: { data: Record<string, unknown> }) => { Object.assign(db.items[0], data); },
    createMany: async ({ data }: { data: Record<string, unknown>[] }) => { db.items.push(...data); },
  },
  orderItemAddon: {
    createMany: async ({ data }: { data: Row[] }) => { db.addons.push(...data); },
    findMany: async () => db.addons,
  },
};
const confirm = jest.fn();
jest.mock("@/db/prisma", () => ({ prisma: {
  $transaction: (fn: (t: unknown) => unknown) => fn(tx),
  order: { findUnique: async () => withItems() },
} }));
jest.mock("query-string", () => ({}));
jest.mock("@/lib/whatsapp", () => ({ sendOrderConfirmation: (...args: unknown[]) => confirm(...args) }));
jest.mock("./reservations", () => ({ reserveOrderStock: jest.fn() }));

import { submitQuickOrder, submitQuickOrderItems, type QuickOrderData } from "./quick-order";

const input = { fullName: "زبون تجربة", phoneNumber: "07701234567", governorate: "Baghdad", address: "الكرادة ٦٢", quantity: 1 } as QuickOrderData;
const send = (addons: { addonId: string; qty: number }[]) => submitQuickOrder(input, PID, { canMerge: async () => true }, addons);

beforeEach(() => { db.order = null; db.items = []; db.addons = []; confirm.mockClear(); });

it("charges add-ons once when the customer sends the same order three times", async () => {
  await send([{ addonId: ADDON, qty: 2 }]);
  expect(db.order!.totalPrice).toBe(39);
  expect((await send([{ addonId: ADDON, qty: 2 }])).kind).toBe("duplicate");
  await send([{ addonId: ADDON, qty: 2 }]);
  expect(db.addons).toHaveLength(1);
  expect(db.order!.totalPrice).toBe(39);
  expect(confirm).toHaveBeenCalledTimes(1);
});

it("still adds an add-on the first order did not have", async () => {
  await send([{ addonId: ADDON, qty: 2 }]);
  expect((await send([{ addonId: ADDON, qty: 2 }, { addonId: OTHER, qty: 1 }])).kind).toBe("merged");
  expect(db.addons.map(a => [a.addonId, a.qty])).toEqual([[ADDON, 2], [OTHER, 1]]);
  expect(db.order!.totalPrice).toBe(41);
});

it("keeps the saved count and leaves a note when the repeat asks for another count", async () => {
  await send([{ addonId: ADDON, qty: 2 }]);
  await send([{ addonId: ADDON, qty: 3 }]);
  expect(db.order!.totalPrice).toBe(39);
  expect(db.order!.notes).toContain("مطلوبة ×3 والمسجَّل ×2");
});

describe("add-ons only", () => {
  const { quantity: _quantity, ...customer } = input;
  const sendOnly = (addons: { addonId: string; qty: number }[]) =>
    submitQuickOrderItems(customer, [{ productId: PID, quantity: 0, addons }], { canMerge: async () => true });

  it("charges the add-ons and delivery without the product", async () => {
    await sendOnly([{ addonId: ADDON, qty: 2 }]);
    expect(db.order).toMatchObject({ totalPrice: 12, quantity: 0 });
    expect(db.items[0]).toMatchObject({ qty: 0, lineTotal: 0 });
    expect(confirm.mock.calls[0][0]).toMatchObject({ product: "باكيت شناطات ×2", quantity: 2 });
  });

  it("needs at least one add-on", async () => {
    await expect(sendOnly([])).rejects.toThrow();
  });

  it("adds the product for real when the customer then orders it", async () => {
    await sendOnly([{ addonId: ADDON, qty: 2 }]);
    expect((await send([])).kind).toBe("merged");
    expect(db.items).toHaveLength(1);
    expect(db.items[0]).toMatchObject({ qty: 1, lineTotal: 27 });
    expect(db.order).toMatchObject({ totalPrice: 39, quantity: 1 });
    expect(db.order!.notes ?? "").not.toContain("طلب مكرّر");
  });

  it("does not drop the product when add-ons are ordered later", async () => {
    await send([]);
    await sendOnly([{ addonId: ADDON, qty: 2 }]);
    expect(db.order).toMatchObject({ totalPrice: 39, quantity: 1 });
  });
});
