import { activePreset, periodLength, periodPresets, previousPeriod, shortDate } from "./period-presets";

const range = (today: string, key: string) => {
  const { from, to } = periodPresets(today).find((p) => p.key === key)!;
  return [from, to];
};

it("builds each period from today's date", () => {
  expect(range("2026-12-24", "today")).toEqual(["2026-12-24", "2026-12-24"]);
  expect(range("2026-12-24", "week")).toEqual(["2026-12-18", "2026-12-24"]);
  expect(range("2026-12-24", "month")).toEqual(["2026-12-01", "2026-12-24"]);
  expect(range("2026-12-24", "lastMonth")).toEqual(["2026-11-01", "2026-11-30"]);
});

it("crosses years and leap months", () => {
  expect(range("2027-01-03", "week")).toEqual(["2026-12-28", "2027-01-03"]);
  expect(range("2027-01-03", "lastMonth")).toEqual(["2026-12-01", "2026-12-31"]);
  expect(range("2028-03-31", "lastMonth")).toEqual(["2028-02-01", "2028-02-29"]);
});

it("marks the shown period, or none when it is custom", () => {
  const presets = periodPresets("2026-12-24");
  expect(activePreset(presets, { from: "2026-12-01", to: "2026-12-24" })).toBe("month");
  expect(activePreset(presets, { from: "2026-11-01", to: "2026-12-24" })).toBeUndefined();
  expect(activePreset(periodPresets("2026-12-01"), { from: "2026-12-01", to: "2026-12-01" })).toBe("month");
});

it("writes dates and lengths in Arabic form", () => {
  expect(shortDate("2026-12-04")).toBe("4/12/2026");
  const len = (from: string, to: string) => periodLength({ from, to });
  expect(len("2026-12-24", "2026-12-24")).toBe("يوم واحد");
  expect(len("2026-12-23", "2026-12-24")).toBe("يومان");
  expect(len("2026-12-18", "2026-12-24")).toBe("7 أيام");
  expect(len("2026-11-01", "2026-12-24")).toBe("54 يوماً");
  expect(len("2026-01-01", "2026-04-10")).toBe("100 يوم");
});

it("finds the equally long period just before", () => {
  expect(previousPeriod({ from: "2026-11-01", to: "2026-12-24" })).toEqual({ from: "2026-09-08", to: "2026-10-31" });
  expect(previousPeriod({ from: "2026-12-24", to: "2026-12-24" })).toEqual({ from: "2026-12-23", to: "2026-12-23" });
});
