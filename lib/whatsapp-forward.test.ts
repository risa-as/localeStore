import { FORWARDED_HEADER, forwardWebhook, getForwardTargets } from "./whatsapp-forward";

describe("getForwardTargets", () => {
  it("keeps https peers, drops invalid, duplicate and self URLs", () => {
    expect(getForwardTargets(
      " https://shin03.com/api/whatsapp/webhook , http://evil.com/x , nonsense, https://shin03.com/api/whatsapp/webhook, https://www.store.al-shafaq03.com/api/whatsapp/webhook",
      "https://store.al-shafaq03.com",
    )).toEqual(["https://shin03.com/api/whatsapp/webhook"]);
    expect(getForwardTargets("", "https://a.com")).toEqual([]);
  });
});

describe("forwardWebhook", () => {
  const body = '{"entry":[]}';
  it("sends the raw body with Meta's signature and the loop guard header", async () => {
    const fetchMock = jest.fn().mockResolvedValue({ ok: true, status: 200 });
    const r = await forwardWebhook(body, "sha256=abc", ["https://shin03.com/api/whatsapp/webhook"], fetchMock as never);
    expect(r).toEqual([{ url: "https://shin03.com/api/whatsapp/webhook", ok: true, status: 200 }]);
    const [, init] = fetchMock.mock.calls[0];
    expect(init.body).toBe(body);
    expect(init.headers["x-hub-signature-256"]).toBe("sha256=abc");
    expect(init.headers[FORWARDED_HEADER]).toBe("1");
  });

  it("retries once on a server or network error, never on a 4xx, and never throws", async () => {
    jest.spyOn(console, "warn").mockImplementation(() => {});
    const flaky = jest.fn().mockRejectedValueOnce(new Error("down")).mockResolvedValueOnce({ ok: true, status: 200 });
    expect((await forwardWebhook(body, "s", ["https://a.com/w"], flaky as never))[0].ok).toBe(true);
    expect(flaky).toHaveBeenCalledTimes(2);
    const rejected = jest.fn().mockResolvedValue({ ok: false, status: 401 });
    expect((await forwardWebhook(body, "s", ["https://a.com/w"], rejected as never))[0]).toMatchObject({ ok: false, status: 401 });
    expect(rejected).toHaveBeenCalledTimes(1);
    const dead = jest.fn().mockRejectedValue(new Error("down"));
    expect((await forwardWebhook(body, "s", ["https://a.com/w"], dead as never))[0].ok).toBe(false);
  });
});
