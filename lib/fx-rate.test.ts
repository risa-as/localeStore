import { effectiveFxRate, formatFxNote, parseFxNote, planFxRevaluation, resolveFxPeriod, validFxBreakdown } from "./fx-rate";

const d = (s: string) => new Date(`${s}T00:00:00.000Z`);
const b = { marketRate: 1520, topupFeeIqd: 1000, topupPerUsd: 100, cardFeePct: 3 };

it("prices a card dollar as market + top-up fee, plus the card fee", () => {
  expect(effectiveFxRate(b)).toBe(1575.9);
  expect(effectiveFxRate({ ...b, topupPerUsd: 300, cardFeePct: 2.75 })).toBeCloseTo((1520 + 1000 / 300) * 1.0275, 4);
  expect(effectiveFxRate({ ...b, topupFeeIqd: 0, cardFeePct: 0 })).toBe(1520);
  expect(validFxBreakdown(b)).toBeNull();
  expect(validFxBreakdown({ ...b, topupPerUsd: 0 })).toMatch(/بالدولار/);
});

it("keeps the breakdown in the note and reads it back", () => {
  const note = formatFxNote({ ...b, cardFeePct: 2.75 }, "  شركة زين  ");
  expect(note).toBe("سوق 1520 · منفذ 1000 د.ع لكل 100$ · بطاقة 2.75%\nشركة زين");
  expect(parseFxNote(note)).toEqual({ breakdown: { ...b, cardFeePct: 2.75 }, note: "شركة زين" });
  expect(parseFxNote(formatFxNote(b))).toEqual({ breakdown: b, note: null });
  expect(parseFxNote("سعر السوق")).toEqual({ breakdown: null, note: "سعر السوق" });
  expect(parseFxNote(null)).toEqual({ breakdown: null, note: null });
});

it("resolves each day to the latest period that covers it", () => {
  const periods = [
    { id: "aug", rate: 1320, fromDate: d("2026-08-01"), toDate: null },
    { id: "oct", rate: 1577, fromDate: d("2026-10-01"), toDate: null },
  ];
  expect(resolveFxPeriod(periods, d("2026-09-30"))?.id).toBe("aug");
  expect(resolveFxPeriod(periods, d("2026-10-01"))?.id).toBe("oct");
  expect(resolveFxPeriod(periods, d("2026-07-31"))).toBeUndefined();
});

it("plans which imported rows change and by how much", () => {
  const periods = [
    { rate: 1500, fromDate: d("2026-08-01"), toDate: d("2026-09-30") },
    { rate: 1575.9, fromDate: d("2026-10-01"), toDate: null },
  ];
  const plan = planFxRevaluation(periods, [
    { id: "a", date: d("2026-09-10"), amount: 10, fxRate: 1500 },
    { id: "b", date: d("2026-10-02"), amount: 20, fxRate: 1500 },
    { id: "c", date: d("2026-07-01"), amount: 5, fxRate: 1300 },
  ]);
  expect([...plan.updates]).toEqual([[1575.9, ["b"]]]);
  expect(plan.changedRows).toBe(1);
  expect(plan.usd).toBe(20);
  expect(plan.diffIQD).toBeCloseTo(20 * 75.9, 6);
  expect(plan.uncoveredDays).toEqual(["2026-07-01"]);
});
