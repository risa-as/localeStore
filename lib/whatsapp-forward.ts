/**
 * تمرير أحداث ويبهوك واتساب إلى المتاجر الأخرى التي تتشارك نفس الرقم.
 *
 * Meta ترسل أحداث الرقم (الرسائل الواردة وحالات التسليم) إلى رابط واحد فقط —
 * Callback URL في تطبيق Meta. المتجر الذي يملك هذا الرابط يمرّر كل حدث كما هو
 * (نفس النص الخام ونفس توقيع x-hub-signature-256) إلى المتاجر الأخرى، فيتحقق
 * كل متجر من التوقيع بنفس App Secret ويقرر بنفسه ما يخصه (lib/whatsapp-tenant.ts).
 *
 * متغير البيئة (في المتجر المستقبِل فقط):
 *   WHATSAPP_FORWARD_URLS  روابط ويبهوك المتاجر الأخرى مفصولة بفواصل، مثل:
 *                          https://shin03.com/api/whatsapp/webhook
 *
 * منع الحلقات: الطلب المُمرَّر يحمل FORWARDED_HEADER، ومن يستقبله لا يمرّره مجدداً.
 */

export const FORWARDED_HEADER = "x-prostore-forwarded";
const TIMEOUT_MS = 8_000;

/** روابط التمرير الصالحة (https فقط، وليست هذا المتجر نفسه). */
export function getForwardTargets(
  raw = process.env.WHATSAPP_FORWARD_URLS ?? "",
  ownUrl = process.env.NEXT_PUBLIC_SERVER_URL ?? "",
): string[] {
  const ownHost = (() => {
    try {
      return new URL(ownUrl).hostname.replace(/^www\./, "");
    } catch {
      return "";
    }
  })();
  const out: string[] = [];
  for (const part of raw.split(",")) {
    const value = part.trim();
    if (!value) continue;
    try {
      const url = new URL(value);
      if (url.protocol !== "https:" && url.hostname !== "localhost") continue;
      if (ownHost && url.hostname.replace(/^www\./, "") === ownHost) continue;
      if (!out.includes(url.toString())) out.push(url.toString());
    } catch {
      // رابط غير صالح — يُتجاهل
    }
  }
  return out;
}

/**
 * يمرّر الحدث إلى كل متجر — محاولتان لكل رابط. لا يرمي أبداً: فشل متجر آخر
 * لا يجوز أن يؤثر على استقبال هذا المتجر. لا يُسجَّل أي محتوى من الرسائل.
 */
export async function forwardWebhook(
  rawBody: string,
  signature: string,
  targets = getForwardTargets(),
  fetchImpl: typeof fetch = fetch,
): Promise<{ url: string; ok: boolean; status?: number }[]> {
  return Promise.all(
    targets.map(async (url) => {
      let status: number | undefined;
      for (let attempt = 1; attempt <= 2; attempt++) {
        try {
          const res = await fetchImpl(url, {
            method: "POST",
            headers: {
              "content-type": "application/json",
              "x-hub-signature-256": signature,
              [FORWARDED_HEADER]: "1",
            },
            body: rawBody,
            signal: AbortSignal.timeout(TIMEOUT_MS),
          });
          status = res.status;
          // 4xx (توقيع مرفوض/غير مُعدّ) لن يتغير بإعادة المحاولة.
          if (res.ok || (res.status >= 400 && res.status < 500)) break;
        } catch {
          status = undefined;
        }
      }
      const ok = status !== undefined && status >= 200 && status < 300;
      if (!ok) console.warn("[whatsapp-forward] failed", { host: new URL(url).host, status: status ?? "network" });
      return { url, ok, status };
    }),
  );
}
