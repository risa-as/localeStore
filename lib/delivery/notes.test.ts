import { buildDeliveryNotes } from "./notes";

it("keeps the staff note and the color, then appends add-ons with counts", () => {
  expect(buildDeliveryNotes(" اتصل قبل الوصول ", [
    { selectedColor: "أسود", addons: [{ name: "كيس شناطات", qty: 2 }, { name: "قفازات", qty: 1 }] },
  ])).toBe("اتصل قبل الوصول | اللون: أسود | الإضافات: كيس شناطات ×2، قفازات ×1");
});

it("merges the same add-on across rows and items, and works without notes or color", () => {
  expect(buildDeliveryNotes(null, [
    { addons: [{ name: "كيس شناطات", qty: 1 }] },
    { selectedColor: null, addons: [{ name: "كيس شناطات", qty: 2 }] },
  ])).toBe("الإضافات: كيس شناطات ×3");
});

it("is unchanged for orders without add-ons", () => {
  expect(buildDeliveryNotes("ملاحظة", [{ selectedColor: "أحمر" }, { selectedColor: "أحمر" }])).toBe("ملاحظة | اللون: أحمر");
  expect(buildDeliveryNotes("", [])).toBeUndefined();
});
