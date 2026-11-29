/**
 * تشفير «الخزنة» داخل المتصفح (WebCrypto) — الخادم لا يرى إلا نصوصاً مشفّرة.
 *
 * هرمية المفاتيح:
 *   - مفتاح بيانات عشوائي (DEK, AES-256-GCM) يشفّر كل العناصر.
 *   - يُغلَّف الـ DEK مرتين:
 *       1) بمفتاح مشتق من كلمة السر الرئيسية (PBKDF2-SHA256, 600k تكرار + ملح).
 *       2) بمفتاح الاسترداد (256 بت عشوائية يحفظها المالك ورقياً).
 *   - تغيير كلمة السر = إعادة تغليف الـ DEK فقط؛ العناصر لا تُعاد.
 *   - كلمة سر خاطئة = فشل فك التغليف (GCM يرفض) — لا حاجة لقيمة تحقق منفصلة.
 *
 * لا يُحفظ أي مفتاح أو كلمة سر خارج ذاكرة الصفحة.
 */

export const PBKDF2_ITERATIONS = 600_000;
const enc = new TextEncoder();
const dec = new TextDecoder();

const subtle = () => {
  const s = globalThis.crypto?.subtle;
  if (!s) throw new Error("المتصفح لا يدعم التشفير الآمن (افتح الصفحة عبر https)");
  return s;
};

export function toB64(bytes: ArrayBuffer | Uint8Array): string {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = "";
  for (const b of u8) s += String.fromCharCode(b);
  return btoa(s);
}
export function fromB64(b64: string): Uint8Array<ArrayBuffer> {
  const s = atob(b64);
  const out = new Uint8Array(new ArrayBuffer(s.length));
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}
const random = (n: number) => globalThis.crypto.getRandomValues(new Uint8Array(new ArrayBuffer(n)));

/* ── مفتاح الاسترداد: 32 بايت بترميز Base32 (Crockford) في مجموعات من 4 ── */
const B32 = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
function base32(bytes: Uint8Array): string {
  let bits = 0, value = 0, out = "";
  for (const b of bytes) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}
function unbase32(text: string): Uint8Array<ArrayBuffer> {
  const clean = text.toUpperCase().replace(/[^0-9A-Z]/g, "").replace(/O/g, "0").replace(/[IL]/g, "1");
  let bits = 0, value = 0;
  const out: number[] = [];
  for (const c of clean) {
    const v = B32.indexOf(c);
    if (v < 0) throw new Error("مفتاح الاسترداد غير صالح");
    value = (value << 5) | v;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  if (out.length !== 32) throw new Error("مفتاح الاسترداد غير صالح");
  return new Uint8Array(out);
}
export function formatRecoveryKey(raw: Uint8Array): string {
  return base32(raw).match(/.{1,4}/g)!.join("-");
}

/* ── اشتقاق وتغليف ── */
async function passwordKek(password: string, salt: Uint8Array<ArrayBuffer>, iterations: number) {
  const base = await subtle().importKey("raw", enc.encode(password.normalize("NFC")), "PBKDF2", false, ["deriveKey"]);
  return subtle().deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["wrapKey", "unwrapKey"],
  );
}
const recoveryKek = (raw: Uint8Array<ArrayBuffer>) =>
  subtle().importKey("raw", raw, { name: "AES-GCM", length: 256 }, false, ["wrapKey", "unwrapKey"]);

async function wrap(dek: CryptoKey, kek: CryptoKey) {
  const iv = random(12);
  const wrapped = await subtle().wrapKey("raw", dek, kek, { name: "AES-GCM", iv });
  return { wrapped: toB64(wrapped), iv: toB64(iv) };
}
async function unwrap(wrapped: string, iv: string, kek: CryptoKey): Promise<CryptoKey> {
  return subtle().unwrapKey("raw", fromB64(wrapped), kek, { name: "AES-GCM", iv: fromB64(iv) },
    { name: "AES-GCM", length: 256 }, true, ["encrypt", "decrypt", "wrapKey"]);
}

/** ما يُحفظ على الخادم — كله غير قابل للقراءة بلا كلمة السر أو مفتاح الاسترداد. */
export type VaultKeys = {
  salt: string;
  iterations: number;
  wrappedKeyPw: string;
  ivPw: string;
  wrappedKeyRec: string;
  ivRec: string;
};

/** إنشاء خزنة جديدة: مفتاح بيانات + مفتاح استرداد يُعرض للمالك مرة واحدة. */
export async function createVault(masterPassword: string, iterations = PBKDF2_ITERATIONS) {
  const dek = await subtle().generateKey({ name: "AES-GCM", length: 256 }, true, ["encrypt", "decrypt"]);
  const salt = random(16);
  const recoveryRaw = random(32);
  const pw = await wrap(dek, await passwordKek(masterPassword, salt, iterations));
  const rec = await wrap(dek, await recoveryKek(recoveryRaw));
  const keys: VaultKeys = {
    salt: toB64(salt), iterations,
    wrappedKeyPw: pw.wrapped, ivPw: pw.iv, wrappedKeyRec: rec.wrapped, ivRec: rec.iv,
  };
  return { keys, dek, recoveryKey: formatRecoveryKey(recoveryRaw) };
}

/** فتح الخزنة بكلمة السر الرئيسية — يرمي خطأً إن كانت خاطئة. */
export async function unlockWithPassword(keys: VaultKeys, masterPassword: string): Promise<CryptoKey> {
  try {
    const kek = await passwordKek(masterPassword, fromB64(keys.salt), keys.iterations);
    return await unwrap(keys.wrappedKeyPw, keys.ivPw, kek);
  } catch {
    throw new Error("كلمة السر الرئيسية غير صحيحة");
  }
}

/** فتح الخزنة بمفتاح الاسترداد (عند نسيان كلمة السر). */
export async function unlockWithRecovery(keys: VaultKeys, recoveryKey: string): Promise<CryptoKey> {
  const raw = unbase32(recoveryKey);
  try {
    return await unwrap(keys.wrappedKeyRec, keys.ivRec, await recoveryKek(raw));
  } catch {
    throw new Error("مفتاح الاسترداد غير صحيح");
  }
}

/** كلمة سر رئيسية جديدة لنفس مفتاح البيانات (ملح جديد). مفتاح الاسترداد يبقى كما هو. */
export async function rewrapWithPassword(dek: CryptoKey, newPassword: string, iterations = PBKDF2_ITERATIONS) {
  const salt = random(16);
  const pw = await wrap(dek, await passwordKek(newPassword, salt, iterations));
  return { salt: toB64(salt), iterations, wrappedKeyPw: pw.wrapped, ivPw: pw.iv };
}

/* ── تشفير العناصر ── */
export type VaultItem = {
  title: string;
  category: string;
  username: string;
  password: string;
  url: string;
  notes: string;
};

export async function encryptItem(dek: CryptoKey, item: VaultItem) {
  const iv = random(12);
  const data = await subtle().encrypt({ name: "AES-GCM", iv }, dek, enc.encode(JSON.stringify(item)));
  return { ciphertext: toB64(data), iv: toB64(iv) };
}

export async function decryptItem(dek: CryptoKey, ciphertext: string, iv: string): Promise<VaultItem> {
  const data = await subtle().decrypt({ name: "AES-GCM", iv: fromB64(iv) }, dek, fromB64(ciphertext));
  const parsed = JSON.parse(dec.decode(data)) as Partial<VaultItem>;
  return {
    title: parsed.title ?? "",
    category: parsed.category ?? "",
    username: parsed.username ?? "",
    password: parsed.password ?? "",
    url: parsed.url ?? "",
    notes: parsed.notes ?? "",
  };
}

/** مولّد كلمات مرور قوية (بلا أحرف ملتبسة). */
export function generatePassword(length = 20): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%^&*-_=+";
  const limit = 256 - (256 % chars.length); // رفض العينات المنحازة
  let out = "";
  while (out.length < length) {
    for (const b of random(length * 2)) {
      if (b < limit && out.length < length) out += chars[b % chars.length];
    }
  }
  return out;
}

/** تقدير بسيط لقوة كلمة السر الرئيسية. */
export function masterPasswordIssue(pw: string): string | null {
  if (pw.length < 12) return "١٢ حرفاً على الأقل — جملة من عدة كلمات أفضل";
  if (/^(.)\1+$/.test(pw)) return "لا تكرّر نفس الحرف";
  return null;
}
