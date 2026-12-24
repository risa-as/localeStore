import { buildDeliveryNotes } from "@/lib/delivery/notes";
import { computeItemsPriceTotal, computeLineTotal } from "@/lib/pricing";
import { orderLines, orderLinesText, orderPieces } from "./order-lines";

const full = { name: "كابسة", qty: 1, addons: [{ name: "باكيت", qty: 2 }] };
const only = { ...full, qty: 0 };

it("lists the product normally and its add-ons when only they are shipped", () => {
  expect(orderLines([full])).toEqual([{ name: "كابسة", qty: 1 }]);
  expect(orderLinesText([only])).toBe("باكيت × 2");
  expect(orderPieces([full])).toBe(1);
  expect(orderPieces([only])).toBe(2);
});

it("prices a zero-unit line at zero", () => {
  expect(computeLineTotal({ quantity: 0, unitPrice: 27 })).toBe(0);
  expect(computeItemsPriceTotal([{ productId: "a", unitPrice: 27, quantity: 0 }, { productId: "b", unitPrice: 10, quantity: 2 }], new Map())).toBe(20);
});

it("warns the courier that the product is not in the parcel", () => {
  expect(buildDeliveryNotes(null, [{ ...only, selectedColor: "أسود" }])).toBe("إضافات فقط بدون المنتج: باكيت ×2");
  expect(buildDeliveryNotes(null, [full])).toBe("الإضافات: باكيت ×2");
});
