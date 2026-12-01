import { paymentProblem, paymentState, round2, wholesaleProfit, wholesaleTotals } from "./wholesale";

it("totals lines with float-safe rounding and caps the discount", () => {
  expect(wholesaleTotals([{ productId: "a", qty: 3, unitPrice: 0.1 }, { productId: "b", qty: 50, unitPrice: 22.35 }], 5))
    .toEqual({ itemsTotal: 1117.8, discount: 5, total: 1112.8 });
  expect(wholesaleTotals([{ productId: "a", qty: 1, unitPrice: 10 }], 99).total).toBe(0);
  expect(round2(0.1 + 0.2)).toBe(0.3);
});

it("tracks paid, remaining and status across partial payments", () => {
  expect(paymentState(1000, [])).toEqual({ paid: 0, remaining: 1000, status: "unpaid" });
  expect(paymentState(1000, [{ amount: "400" }])).toEqual({ paid: 400, remaining: 600, status: "partial" });
  expect(paymentState(1000, [{ amount: "400" }, { amount: 600 }])).toEqual({ paid: 1000, remaining: 0, status: "paid" });
});

it("rejects zero, overpaying and paying a settled sale", () => {
  expect(paymentProblem(1000, 400, 0)).toContain("أكبر من صفر");
  expect(paymentProblem(1000, 400, 600.01)).toContain("أكبر من المتبقي");
  expect(paymentProblem(1000, 400, 600)).toBeNull();
  expect(paymentProblem(1000, 1000, 1)).toContain("مدفوع بالكامل");
});

it("computes profit without ad cost", () => {
  expect(wholesaleProfit(1112.8, 800, 10)).toEqual({ profit: 302.8, margin: 27.21 });
});
