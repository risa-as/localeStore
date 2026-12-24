jest.mock("@/db/prisma", () => ({ prisma: {} }));
import { reallocateDispatchedOrder, transitionOrder } from "./status-service";

function fixture() {
  const orders = new Map<string, any>();
  const allocations: any[] = [];
  const outbox = new Map<string, any>();
  for (const id of ["A", "B", "C"]) orders.set(id, { id, status: "home", inventoryDispatchedAt: null, inventoryReturnedAt: null, deliveredAt: null, fullName: "Test", phoneNumber: "07000000000", totalPrice: 30, orderitems: [{ productId: "P", qty: 1, costPrice: 99, name: "Product", costTotal: null }] });
  const tx: any = {
    $queryRaw: jest.fn(),
    order: {
      findUniqueOrThrow: async ({ where }: any) => structuredClone(orders.get(where.id)),
      update: async ({ where, data }: any) => Object.assign(orders.get(where.id), data),
    },
    product: { findUniqueOrThrow: async () => ({ stock: 3 }) },
    productBatch: { findMany: async () => [{ id: "first", quantity: 1, costPrice: 10 }, { id: "second", quantity: 2, costPrice: 20 }] },
    orderItem: {
      aggregate: async () => ({ _sum: { qty: 0 } }),
      update: async ({ where, data }: any) => Object.assign(orders.get(where.orderId_productId.orderId).orderitems[0], data),
      updateMany: async ({ where, data }: any) => orders.get(where.orderId).orderitems.forEach((i: any) => Object.assign(i, data)),
    },
    inventoryAllocation: {
      findMany: async ({ where }: any) => allocations.filter(a => !a.returnedAt && (!where?.productId || a.productId === where.productId)),
      deleteMany: async ({ where }: any) => { for (let i = allocations.length - 1; i >= 0; i--) if (allocations[i].orderId === where.orderId && !allocations[i].returnedAt) allocations.splice(i, 1); },
      create: async ({ data }: any) => allocations.push({ ...data, returnedAt: null }),
      updateMany: async ({ where, data }: any) => allocations.filter(a => a.orderId === where.orderId && !a.returnedAt).forEach(a => Object.assign(a, data)),
    },
    orderStatusEvent: { create: async () => ({ id: "event" }) },
    messageOutbox: { upsert: async ({ where, create }: any) => { if (!outbox.has(where.eventKey)) outbox.set(where.eventKey, create); } },
  };
  return { tx, orders, allocations, outbox };
}

it("returning A preserves B's cost and releases A's original batch only on receipt", async () => {
  const { tx, orders, allocations, outbox } = fixture();
  await transitionOrder(tx, "A", "pending", "test");
  await transitionOrder(tx, "B", "pending", "test");
  expect(orders.get("B").orderitems[0].costTotal).toBe(20);
  await transitionOrder(tx, "A", "returned", "test");
  expect(allocations.find(a => a.orderId === "A").returnedAt).toBeNull();
  await transitionOrder(tx, "A", "returnReceived", "test");
  await transitionOrder(tx, "C", "pending", "test");
  expect(orders.get("B").orderitems[0].costTotal).toBe(20);
  expect(orders.get("C").orderitems[0].costTotal).toBe(10);
  expect(outbox.size).toBe(1);
});

it("repeated transitions do not allocate twice or create another return inquiry", async () => {
  const { tx, allocations, outbox } = fixture();
  await transitionOrder(tx, "A", "pending", "test");
  expect(await transitionOrder(tx, "A", "pending", "test")).toBe(false);
  expect(allocations).toHaveLength(1);
  await transitionOrder(tx, "A", "returned", "test");
  await transitionOrder(tx, "A", "returned", "test");
  expect(outbox.size).toBe(1);
  await expect(transitionOrder(tx, "A", "home", "test")).rejects.toThrow();
});

it("dispatches an order even when stock ran out, costing the shortfall at the item's cost", async () => {
  const { tx, orders, allocations } = fixture();
  orders.set("D", { ...structuredClone(orders.get("A")), id: "D" });
  for (const id of ["A", "B", "C"]) await transitionOrder(tx, id, "pending", "test");
  // The two batches (3 units) are used up; D still goes to the courier.
  await expect(transitionOrder(tx, "D", "pending", "test")).resolves.toBe(true);
  expect(orders.get("D").status).toBe("pending");
  expect(allocations.filter(a => a.orderId === "D")).toEqual([expect.objectContaining({ quantity: 1, unitCost: 99 })]);
  expect(allocations.find(a => a.orderId === "D").batchId).toBeUndefined();
  expect(orders.get("D").orderitems[0].costTotal).toBe(99);
});

it("redoes the stock and cost of a dispatched order after its quantity is edited", async () => {
  const { tx, orders, allocations } = fixture();
  await transitionOrder(tx, "A", "pending", "test");
  expect(orders.get("A").orderitems[0].costTotal).toBe(10);
  // The admin changes the quantity from 1 to 3 while the order is with the courier.
  orders.get("A").orderitems[0].qty = 3;
  await expect(reallocateDispatchedOrder(tx, "A")).resolves.toBe(true);
  expect(allocations.filter(a => a.orderId === "A").reduce((sum, a) => sum + a.quantity, 0)).toBe(3);
  expect(orders.get("A").orderitems[0].costTotal).toBe(10 + 2 * 20);
  // Back to 1: the extra units return to the shelf for the next order.
  orders.get("A").orderitems[0].qty = 1;
  await reallocateDispatchedOrder(tx, "A");
  await transitionOrder(tx, "B", "pending", "test");
  expect(orders.get("B").orderitems[0].costTotal).toBe(20);
  // An order still at home has nothing to redo.
  await expect(reallocateDispatchedOrder(tx, "C")).resolves.toBe(false);
});

it("moving a pending order back home releases its stock, clears its cost and barcode", async () => {
  const { tx, orders, allocations } = fixture();
  await transitionOrder(tx, "A", "pending", "test");
  Object.assign(orders.get("A"), { deliveryTrackingId: "QR123", deliverySentAt: new Date(), deliveryRawStatus: "1" });
  expect(allocations).toHaveLength(1);
  await transitionOrder(tx, "A", "home", "test");
  const a = orders.get("A");
  expect(a.status).toBe("home");
  expect(allocations).toHaveLength(0);
  expect(a.orderitems[0].costTotal).toBeNull();
  expect(a).toMatchObject({ inventoryDispatchedAt: null, deliveryTrackingId: null, deliverySentAt: null, deliveryRawStatus: null });
  // يُشحن من جديد بشكل طبيعي
  await transitionOrder(tx, "A", "pending", "test");
  expect(allocations).toHaveLength(1);
  expect(orders.get("A").orderitems[0].costTotal).toBe(10);
});

it("still blocks a returned (not yet received) order from going straight back home", async () => {
  const { tx } = fixture();
  await transitionOrder(tx, "A", "pending", "test");
  await transitionOrder(tx, "A", "returned", "test");
  await expect(transitionOrder(tx, "A", "home", "test")).rejects.toThrow("استلم الراجع");
});

it("ships an add-ons-only line without taking the product out of stock", async () => {
  const { tx, orders, allocations } = fixture();
  Object.assign(orders.get("A").orderitems[0], { qty: 0, addons: [{ name: "Pack", qty: 2 }] });
  await transitionOrder(tx, "A", "pending", "test");
  expect(allocations).toHaveLength(0);
  expect(orders.get("A").orderitems[0].costTotal).toBe(0);
});
