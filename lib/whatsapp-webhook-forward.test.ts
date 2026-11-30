import crypto from "crypto";

const forwardWebhook = jest.fn(async () => []);
const afterCallbacks: (() => unknown)[] = [];
jest.mock("next/server", () => ({
  NextResponse: { json: (b: unknown, i?: ResponseInit) => new Response(JSON.stringify(b), i) },
  after: (cb: () => unknown) => afterCallbacks.push(cb),
}));
jest.mock("@/lib/whatsapp-forward", () => ({
  ...jest.requireActual("@/lib/whatsapp-forward"),
  forwardWebhook: (...a: unknown[]) => forwardWebhook(...(a as [])),
}));
jest.mock("@/db/prisma", () => ({ prisma: {} }));
jest.mock("@/lib/whatsapp", () => ({ getWaConfig: () => ({ appSecret: "secret" }), toLocalPhone: (p: string) => p }));
jest.mock("@/lib/whatsapp-status", () => ({ advanceWaStatus: jest.fn() }));
jest.mock("@/lib/orders/return-inquiry", () => ({ RETURN_INQUIRY_STATUSES: [] }));
jest.mock("@/lib/whatsapp-tenant", () => ({ resolveInboundOwnership: jest.fn(), ownsStatusUpdate: jest.fn() }));

import { POST } from "@/app/api/whatsapp/webhook/route";

const body = JSON.stringify({ entry: [] });
const sig = "sha256=" + crypto.createHmac("sha256", "secret").update(body).digest("hex");
const req = (headers: Record<string, string>) => new Request("https://x/api/whatsapp/webhook", { method: "POST", body, headers });

beforeEach(() => {
  forwardWebhook.mockClear();
  afterCallbacks.length = 0;
  process.env.WHATSAPP_FORWARD_URLS = "https://shin03.com/api/whatsapp/webhook";
  process.env.NEXT_PUBLIC_SERVER_URL = "https://store.al-shafaq03.com";
});

it("forwards a signed Meta event to the peer store after responding", async () => {
  const res = await POST(req({ "x-hub-signature-256": sig }));
  expect(res.status).toBe(200);
  await Promise.all(afterCallbacks.map((cb) => cb()));
  expect(forwardWebhook).toHaveBeenCalledWith(body, sig);
});

it("does not forward an already forwarded event, an unsigned one, or without targets", async () => {
  await POST(req({ "x-hub-signature-256": sig, "x-prostore-forwarded": "1" }));
  expect((await POST(req({ "x-hub-signature-256": "sha256=bad" }))).status).toBe(401);
  process.env.WHATSAPP_FORWARD_URLS = "";
  await POST(req({ "x-hub-signature-256": sig }));
  expect(afterCallbacks).toHaveLength(0);
});
