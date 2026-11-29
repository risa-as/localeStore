import { prisma } from "@/db/prisma";
import { getOrderProfitStats } from "@/lib/actions/order.actions";

jest.mock("@/db/prisma", () => ({ prisma: { order: { findMany: jest.fn() } } }));
jest.mock("@/auth", () => ({ auth: jest.fn() }));
jest.mock("@/lib/authorization", () => ({ requireAdministrator: jest.fn(), requireStaff: jest.fn() }));
jest.mock("@/lib/orders/internal-operations", () => ({}));
jest.mock("@/lib/orders/message-outbox", () => ({}));
jest.mock("@/lib/actions/facebook.actions", () => ({}));
jest.mock("@/lib/actions/cart.actions", () => ({}));
jest.mock("@/lib/actions/expense.actions", () => ({}));
jest.mock("@/lib/delivery", () => ({}));
jest.mock("@/lib/whatsapp", () => ({}));
jest.mock("@/lib/fefo-cogs", () => ({ buildFefoContexts: jest.fn(async () => new Map()), saleKey: jest.fn() }));
jest.mock("@/lib/utils", () => ({
  convertArabicToEnglishNumbers: (value: string) => value,
  formatNumberWithDecimal: (value: number) => value.toFixed(2),
}));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("next/server", () => ({ after: jest.fn() }));
jest.mock("./status-service", () => ({}));

const PID = "d177c605-bbd0-48fc-8134-02b12a33a2bc";

it("counts add-on revenue and cost in the product's profit and keeps the order consistent", async () => {
  // كبّاسة 20 ×1 (كلفة 8) + إضافة 5 ×2 (كلفة 2 للقطعة) + توصيل 5، والتوصيل الفعلي 4.
  const order = {
    id: "o1", createdAt: new Date("2026-11-10T10:00:00Z"), totalPrice: 35, manualDiscount: 0,
    shippingPrice: 5, actualShippingCost: 4, governorate: "Baghdad",
    orderitems: [{
      productId: PID, name: "كبّاسة", qty: 1, price: 20, costPrice: 8, costTotal: null, lineTotal: 20, shippingPrice: 5,
      addons: [{ price: 5, costPrice: 2, qty: 2 }],
    }],
  };
  jest.mocked(prisma.order.findMany as jest.Mock)
    .mockResolvedValueOnce([order]) // الطلبات المحققة
    .mockResolvedValueOnce([]); // الراجعة
  const stats = await getOrderProfitStats({ from: new Date("2026-11-01T12:00:00Z"), to: new Date("2026-11-30T12:00:00Z") });
  const p = stats.productStats.find((s) => s.productId === PID)!;
  expect(p.totalRevenue).toBeCloseTo(31); // 35 − 4 توصيل فعلي
  expect(p.totalCost).toBeCloseTo(12); // 8 منتج + 2×2 إضافة
  expect(p.totalProfit).toBeCloseTo(19);
  expect(stats.inconsistentOrders).toEqual([]); // الإجمالي = المنتج + الإضافات + التوصيل
});
