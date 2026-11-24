import { prisma } from "@/db/prisma";
import { previewFxRateEdit, updateFxRate } from "./adspend.actions";

jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/authorization", () => ({ requireAdministrator: jest.fn() }));
jest.mock("@/lib/meta/adspend", () => ({}));
jest.mock("@/lib/meta/adspend-storage", () => ({}));
jest.mock("@/db/prisma", () => {
  const prisma = {
    fxRate: { findUnique: jest.fn(), findMany: jest.fn(), update: jest.fn() },
    adSpendDaily: { findMany: jest.fn() },
    $executeRaw: jest.fn(),
    $transaction: jest.fn(),
  };
  prisma.$transaction.mockImplementation(async (fn: (tx: typeof prisma) => unknown) => fn(prisma));
  return { prisma };
});

const d = (s: string) => new Date(`${s}T00:00:00.000Z`);
const db = jest.mocked(prisma, { shallow: false });

beforeEach(() => {
  jest.clearAllMocks();
  db.fxRate.findUnique.mockResolvedValue({ id: "oct", rate: 1577, fromDate: d("2026-10-01"), toDate: null, note: null } as never);
  db.fxRate.findMany.mockResolvedValue([{ id: "aug", rate: 1320, fromDate: d("2026-08-01"), toDate: d("2026-09-30"), note: null }] as never);
  db.adSpendDaily.findMany.mockResolvedValue([
    { id: "r1", date: d("2026-10-05"), amount: 10, fxRate: 1320 },
    { id: "r2", date: d("2026-10-06"), amount: 5, fxRate: 1577 },
  ] as never);
});

const breakdown = { marketRate: 1520, topupFeeIqd: 1000, topupPerUsd: 100, cardFeePct: 3 };

it("previews the profit-page effect of an edit without saving", async () => {
  const r = await previewFxRateEdit({ id: "oct", breakdown, fromDate: "2026-10-01", toDate: null });
  expect(r).toEqual({ success: true, preview: { rate: 1575.9, changedRows: 2, usd: 15, diffIQD: expect.any(Number) } });
  if (r.success) expect(r.preview.diffIQD).toBeCloseTo(10 * (1575.9 - 1320) + 5 * (1575.9 - 1577), 6);
  expect(db.fxRate.update).not.toHaveBeenCalled();
  expect(db.$executeRaw).not.toHaveBeenCalled();
});

it("saves the rate computed on the server, keeps the breakdown in the note and revalues imported rows", async () => {
  const r = await updateFxRate({ id: "oct", breakdown, rate: 99999, fromDate: "2026-10-01", note: "منفذ أبو علي" });
  expect(r).toMatchObject({ success: true, revaluedRows: 2 });
  expect(db.fxRate.update).toHaveBeenCalledWith({ where: { id: "oct" }, data: {
    rate: 1575.9, fromDate: d("2026-10-01"), toDate: null, note: "سوق 1520 · منفذ 1000 د.ع لكل 100$ · بطاقة 3%\nمنفذ أبو علي" } });
  expect(db.$executeRaw).toHaveBeenCalledTimes(1);
  // Rows are read in both the old and the new date range.
  expect(db.adSpendDaily.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { date: { gte: d("2026-10-01") }, fxRate: { not: null } } }));
});

it("refuses an edit that would leave imported spend without a rate", async () => {
  const r = await updateFxRate({ id: "oct", rate: 1576, fromDate: "2026-10-06", toDate: null });
  expect(r.success).toBe(false);
  expect(r.message).toContain("بلا سعر");
  expect(db.fxRate.update).not.toHaveBeenCalled();
});
