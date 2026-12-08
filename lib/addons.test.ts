import { addonsTotals, getAddonRemaining, resolveAddonSelection, restockedAddonCost, syncProductAddons } from "./addons";

jest.mock("@/db/prisma", () => ({ prisma: {} }));

const P = "11111111-1111-4111-8111-111111111111";
const A1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const A2 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const A3 = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

describe("addonsTotals", () => {
  it("multiplies price and cost by the chosen count", () => {
    expect(addonsTotals([
      { price: "5", costPrice: "2", qty: 3 },
      { price: 1.5, costPrice: 0.5, qty: 2 },
    ])).toEqual({ revenue: 18, cost: 7 });
  });
});

describe("syncProductAddons", () => {
  it("updates kept add-ons, creates new ones in order and deletes removed ones", async () => {
    const tx = {
      productAddon: {
        findMany: jest.fn().mockResolvedValue([{ id: A1 }, { id: A2 }]),
        deleteMany: jest.fn(),
        update: jest.fn(),
        create: jest.fn(),
      },
    };
    const base = { description: "", price: "5", costPrice: "2", stock: 10, isActive: true };
    await syncProductAddons(tx as never, P, [
      { ...base, id: A2, name: "الثانية" },
      { ...base, name: "جديدة" },
      { ...base, id: A3, name: "معرّف ليس للمنتج" }, // يُنشأ جديداً، لا يُعدَّل
    ]);
    expect(tx.productAddon.deleteMany).toHaveBeenCalledWith({ where: { id: { in: [A1] } } });
    expect(tx.productAddon.update).toHaveBeenCalledWith({ where: { id: A2 }, data: expect.objectContaining({ name: "الثانية", sortOrder: 0 }) });
    expect(tx.productAddon.create).toHaveBeenCalledTimes(2);
    expect(tx.productAddon.create).toHaveBeenCalledWith({ data: expect.objectContaining({ name: "جديدة", sortOrder: 1, productId: P }) });
  });
});

describe("resolveAddonSelection", () => {
  const tx = (rows: object[]) => ({ productAddon: { findMany: jest.fn().mockResolvedValue(rows) } });
  it("snapshots name, price and cost with the chosen count", async () => {
    const r = await resolveAddonSelection(tx([{ id: A1, name: "شفرات", price: "5", costPrice: "2", isActive: true }]) as never, P, [{ addonId: A1, qty: 2 }]);
    expect(r).toEqual([{ addonId: A1, name: "شفرات", price: "5", costPrice: "2", qty: 2 }]);
  });
  it("rejects an add-on of another product or one that was turned off", async () => {
    await expect(resolveAddonSelection(tx([]) as never, P, [{ addonId: A1, qty: 1 }])).rejects.toThrow("لم تعد متاحة");
    await expect(resolveAddonSelection(tx([{ id: A1, isActive: false }]) as never, P, [{ addonId: A1, qty: 1 }])).rejects.toThrow("لم تعد متاحة");
  });
  it("does nothing without a selection", async () => {
    expect(await resolveAddonSelection(tx([]) as never, P, undefined)).toEqual([]);
  });
});

describe("getAddonRemaining", () => {
  it("subtracts units in stock-consuming orders and allows going below zero", async () => {
    const db = { orderItemAddon: { findMany: jest.fn().mockResolvedValue([
      { addonId: A1, qty: 3 }, { addonId: A1, qty: 4 }, { addonId: A2, qty: 1 },
    ]) } };
    const r = await getAddonRemaining([{ id: A1, stock: 5 }, { id: A2, stock: 10 }, { id: A3, stock: 2 }], db as never);
    expect([...r]).toEqual([[A1, -2], [A2, 9], [A3, 2]]);
  });
});


describe("restockedAddonCost", () => {
  it("averages what is left with the new delivery", () => {
    // 10 left at 2, 30 new at 3 → (20 + 90) / 40 = 2.75
    expect(restockedAddonCost(10, 2, 30, 3)).toBe(2.75);
  });
  it("uses the new cost when nothing is left", () => {
    expect(restockedAddonCost(0, 2, 30, 3)).toBe(3);
  });
  it("treats an oversold (negative) balance as empty", () => {
    expect(restockedAddonCost(-1, 2, 50, 4)).toBe(4);
  });
});
