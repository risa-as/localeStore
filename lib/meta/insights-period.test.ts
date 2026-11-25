import { insightsPeriodRange } from "./insights-period";

// 2026-11-25 01:30 in Baghdad (still 2026-11-24 in UTC).
const now = new Date("2026-11-24T22:30:00.000Z");
const at = (day: string) => new Date(new Date(`${day}T00:00:00.000Z`).getTime() - 3 * 3600_000);

describe("insightsPeriodRange — Baghdad days, matching Meta presets", () => {
  it("uses the Baghdad calendar day for today and yesterday", () => {
    expect(insightsPeriodRange({ datePreset: "today" }, now)).toEqual({ from: at("2026-11-25"), to: at("2026-11-26") });
    expect(insightsPeriodRange({ datePreset: "yesterday" }, now)).toEqual({ from: at("2026-11-24"), to: at("2026-11-25") });
  });

  it("excludes today from last_7d and last_30d, like Meta", () => {
    expect(insightsPeriodRange({ datePreset: "last_7d" }, now)).toEqual({ from: at("2026-11-18"), to: at("2026-11-25") });
    expect(insightsPeriodRange({ datePreset: "last_30d" }, now)).toEqual({ from: at("2026-10-26"), to: at("2026-11-25") });
    expect(insightsPeriodRange({}, now)).toEqual(insightsPeriodRange({ datePreset: "last_30d" }, now));
  });

  it("covers whole months, including across a year boundary", () => {
    expect(insightsPeriodRange({ datePreset: "this_month" }, now)).toEqual({ from: at("2026-11-01"), to: at("2026-11-26") });
    expect(insightsPeriodRange({ datePreset: "last_month" }, now)).toEqual({ from: at("2026-10-01"), to: at("2026-11-01") });
    const jan = new Date("2027-01-10T09:00:00.000Z");
    expect(insightsPeriodRange({ datePreset: "last_month" }, jan)).toEqual({ from: at("2026-12-01"), to: at("2027-01-01") });
  });

  it("includes both ends of a custom range and has no start for maximum", () => {
    expect(insightsPeriodRange({ since: "2026-11-01", until: "2026-11-03" }, now)).toEqual({ from: at("2026-11-01"), to: at("2026-11-04") });
    expect(insightsPeriodRange({ datePreset: "maximum" }, now)).toEqual({ from: null, to: at("2026-11-26") });
  });
});
