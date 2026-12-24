import { addonProfits, campaignProfits, campaignVerdict, itemMoney, orderProfit, profitTotals, type ProfitOrder } from "./profit-breakdown";

const order = (id: string, extra: Partial<ProfitOrder> = {}): ProfitOrder => ({
  id, t: 1, customer: "زبون", governorate: "Baghdad", status: "completed", qty: 1,
  collected: 39, delivery: 4, goodsCost: 12, addons: [{ name: "باكيت", qty: 2, price: 3.5, cost: 1.5 }], ...extra,
});
const plain = (id: string, extra: Partial<ProfitOrder> = {}) => order(id, { collected: 32, addons: [], ...extra });

it("takes delivery, goods and add-on cost off the order total", () => {
  expect(orderProfit(order("a"))).toBe(20); // 39 − 4 − 12 − 3
  expect(orderProfit(plain("b"))).toBe(16);
});

it("needs no discount line: a discounted order simply collected less", () => {
  expect(orderProfit(order("a", { collected: 36 }))).toBe(17);
});

it("splits a multi-product order by the value of each line", () => {
  const items = [{ qty: 1, price: 30, addons: [] }, { qty: 2, price: 5, addons: [] }];
  const o = { totalPrice: 44, actualShippingCost: 4 };
  expect(itemMoney(o, items, items[0])).toEqual({ collected: 33, delivery: 3 });
  expect(itemMoney(o, items, items[1])).toEqual({ collected: 11, delivery: 1 });
});

it("counts completed orders only and compares orders with and without add-ons", () => {
  const t = profitTotals([order("a"), plain("b"), order("c", { status: "pending" }), order("d", { status: "returnReceived" })]);
  expect(t).toMatchObject({ orders: 2, profit: 36, addonProfit: 4, withAddons: 1, avgWithAddons: 20, avgWithoutAddons: 16 });
  expect(t.collected - t.delivery - t.goodsCost - t.addonCost).toBe(t.profit);
});

it("shares an order between campaigns running together so the sum stays the product's profit", () => {
  const orders = [order("a"), plain("b"), plain("c"), order("p", { status: "pending" }), plain("r", { status: "returned" }),
    order("only", { qty: 0, collected: 12, goodsCost: 0 })];
  const { campaigns, outside } = campaignProfits(orders, ["x", "y"], { a: ["x"], b: ["x", "y"], p: ["y"], r: ["y"], only: ["x"] });
  const x = campaigns.get("x")!;
  const y = campaigns.get("y")!;
  expect(x).toMatchObject({ orders: 2, shared: 1, weight: 1.5, profit: 28, addonProfit: 4, productProfit: 24 });
  expect(y).toMatchObject({ orders: 3, shared: 1, profit: 8, expected: 20, openOrders: 1 }); // الراجع بلا ربح ولا خسارة
  expect(outside.orders).toBe(2); // c و«إضافات فقط»
  expect(x.profit + y.profit + outside.profit).toBe(profitTotals(orders).profit);
});

it("does not call a campaign a loss while its open orders can still cover it", () => {
  expect(campaignVerdict(50, 100, 0)).toBe("win");
  expect(campaignVerdict(5, 100, 0)).toBe("even");
  expect(campaignVerdict(-50, 100, 60)).toBe("open");
  expect(campaignVerdict(-50, 100, 0)).toBe("loss");
});

it("separates an add-on's profit by batch cost", () => {
  const later = order("b", { t: 9, addons: [{ name: "باكيت", qty: 3, price: 3.5, cost: 3 }] });
  const [row] = addonProfits([later, order("a"), order("x", { status: "home" })]);
  expect(row).toMatchObject({ qty: 5, orders: 2, revenue: 17.5, cost: 12, profit: 5.5 });
  expect(row.tiers.map((x) => [x.cost, x.qty, x.profit])).toEqual([[1.5, 2, 4], [3, 3, 1.5]]);
});
