import { buildRunWindows, extendActive, inWindows, mergeWindows, reconcileOrders, tallyInWindows } from "./run-windows";

const H = 3600_000;
const bg = (day: string, hour: number) => Date.UTC(+day.slice(0, 4), +day.slice(5, 7) - 1, +day.slice(8, 10), hour) - 3 * H;
const hr = (cid: string, day: string, hour: number, spend = "1") => ({
  campaign_id: cid,
  date_start: day,
  spend,
  hourly_stats_aggregated_by_advertiser_time_zone: `${String(hour).padStart(2, "0")}:00:00 - ${String(hour).padStart(2, "0")}:59:59`,
});

describe("run windows", () => {
  it("joins short overnight gaps but splits on a real stop", () => {
    const rows = [
      hr("c", "2026-11-05", 15), hr("c", "2026-11-05", 16),
      // 17–19 لا عرض (فجوة 3 ساعات) — ما زالت تعمل
      hr("c", "2026-11-05", 20), hr("c", "2026-11-07", 11),
      // إعادة تشغيل يوم 18
      hr("c", "2026-11-18", 9), hr("c", "2026-11-25", 22),
      hr("c", "2026-11-05", 18, "0"), // صرف صفر لا يُحتسب
    ];
    const w = buildRunWindows(rows, [], 3).get("c")!;
    expect(w).toEqual([
      [bg("2026-11-05", 15), bg("2026-11-05", 21)],
      [bg("2026-11-07", 11), bg("2026-11-07", 12)],
      [bg("2026-11-18", 9), bg("2026-11-18", 10)],
      [bg("2026-11-25", 22), bg("2026-11-25", 23)],
    ]);
  });

  it("uses whole days only where hourly data is missing", () => {
    const w = buildRunWindows(
      [hr("c", "2026-03-07", 10)],
      [
        { campaign_id: "c", date_start: "2025-01-01", spend: "5" },
        { campaign_id: "c", date_start: "2026-03-07", spend: "5" },
      ],
      3,
    ).get("c")!;
    expect(w).toEqual([
      [bg("2025-01-01", 0), bg("2025-01-02", 0)],
      [bg("2026-03-07", 10), bg("2026-03-07", 11)],
    ]);
  });

  it("merges overlapping windows", () => {
    expect(mergeWindows([[6 * H, 9 * H], [0, 2 * H], [8 * H, 10 * H]])).toEqual([[0, 2 * H], [6 * H, 10 * H]]);
    expect(mergeWindows([[5 * H, 6 * H], [0, 2 * H]])).toEqual([[0, 6 * H]]); // فجوة 3 ساعات تُوصل
  });

  it("extends an active campaign's last window to now only if recent", () => {
    const now = 20 * H;
    expect(extendActive([[10 * H, 18 * H]], now)).toEqual([[10 * H, 20 * H]]);
    expect(extendActive([[10 * H, 12 * H]], now)).toEqual([[10 * H, 12 * H]]);
  });

  it("counts only orders inside the windows, end exclusive, summed across runs", () => {
    const ws: [number, number][] = [[0, 10], [20, 30]];
    expect(inWindows(10, ws)).toBe(false);
    expect(inWindows(20, ws)).toBe(true);
    const r = tallyInWindows(
      [
        { t: 5, status: "home" },
        { t: 15, status: "home" }, // بين التشغيلتين
        { t: 25, status: "completed" },
        { t: 29, status: "pending" },
        { t: 26, status: "cancelled" },
      ],
      ws,
      ["home", "pending", "completed"] as const,
    );
    expect(r).toEqual({ home: 1, pending: 1, completed: 1 });
  });
});

describe("reconcileOrders", () => {
  it("splits orders into inside/outside and counts overlap extras", () => {
    const r = reconcileOrders(
      [
        { t: 5, status: "completed" }, // حملة A فقط
        { t: 25, status: "completed" }, // A و B معاً
        { t: 50, status: "returnReceived" }, // خارج الحملات
        { t: 6, status: "cancelled" }, // خارج الحالات
      ],
      [
        [[0, 10], [20, 30]],
        [[22, 40]],
      ],
      ["completed", "returnReceived"] as const,
    );
    expect(r.total).toEqual({ completed: 2, returnReceived: 1 });
    expect(r.inside).toEqual({ completed: 2, returnReceived: 0 });
    expect(r.outside).toEqual({ completed: 0, returnReceived: 1 });
    expect(r.overlap).toBe(1);
  });
});
