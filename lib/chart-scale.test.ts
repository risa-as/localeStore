import { changeFrom, labelIndexes, niceTicks } from "./chart-scale";

it("picks round ticks that cover the values and include zero", () => {
  expect(niceTicks([0, 4100])).toEqual([0, 2000, 4000, 6000]);
  expect(niceTicks([0, 18], 4, true)).toEqual([0, 5, 10, 15, 20]);
  expect(niceTicks([1, 2], 4, true)).toEqual([0, 1, 2]);
  expect(niceTicks([-30, 80])).toEqual([-50, 0, 50, 100]);
  expect(niceTicks([-80, -10])).toEqual([-80, -60, -40, -20, 0]);
  expect(niceTicks([0, 0])[0]).toBe(0);
  expect(niceTicks([0, 0]).length).toBeGreaterThan(1);
});

it("always labels the first and last day", () => {
  expect(labelIndexes(54, 6)).toEqual([0, 11, 21, 32, 42, 53]);
  expect(labelIndexes(3, 6)).toEqual([0, 1, 2]);
  expect(labelIndexes(1, 6)).toEqual([0]);
  expect(labelIndexes(0, 6)).toEqual([]);
});

it("writes changes the way they are read", () => {
  expect(changeFrom(120, 100)).toEqual({ direction: "up", text: "20.0%" });
  expect(changeFrom(80, 100)).toEqual({ direction: "down", text: "20.0%" });
  expect(changeFrom(854.6, 100)).toEqual({ direction: "up", text: "×8.5" });
  expect(changeFrom(4183.2, 100)).toEqual({ direction: "up", text: "×42" });
  expect(changeFrom(5, 5)).toEqual({ direction: "same", text: "بلا تغيير" });
  expect(changeFrom(50, -10)).toEqual({ direction: "up", text: "ارتفع" });
  expect(changeFrom(-50, 100)).toEqual({ direction: "down", text: "150.0%" });
});
