import { parseBaghdadDateTime, splitRemoteByStart } from "./remote-history";

describe("parseBaghdadDateTime", () => {
  it("reads Modon's Baghdad-local timestamp", () => {
    expect(parseBaghdadDateTime("2026-07-19 17:12:04")?.toISOString()).toBe("2026-07-19T14:12:04.000Z");
  });
  it("returns null for missing or malformed values", () => {
    expect(parseBaghdadDateTime(null)).toBeNull();
    expect(parseBaghdadDateTime("yesterday")).toBeNull();
  });
});

describe("splitRemoteByStart", () => {
  const first = new Date("2026-07-19T14:12:04Z");
  const at = (iso: string) => ({ createdAt: new Date(iso) });

  it("drops account history from before the system started", () => {
    const remote = [at("2024-12-02T00:00:00Z"), at("2026-07-10T00:00:00Z"), at("2026-07-20T00:00:00Z")];
    const { inScope, olderHistory } = splitRemoteByStart(remote, first);
    expect(inScope).toHaveLength(1);
    expect(olderHistory).toBe(2);
  });

  it("keeps orders inside the one-day margin and orders with no date", () => {
    const remote = [at("2026-07-18T20:00:00Z"), { createdAt: null }];
    expect(splitRemoteByStart(remote, first).inScope).toHaveLength(2);
  });

  it("keeps everything when nothing was ever sent", () => {
    expect(splitRemoteByStart([at("2020-01-01T00:00:00Z")], null).olderHistory).toBe(0);
  });
});
