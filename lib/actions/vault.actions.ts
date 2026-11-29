"use server";

import { z } from "zod";
import { prisma } from "@/db/prisma";
import { requireAdministrator } from "@/lib/authorization";

/**
 * «الخزنة» — للمدير فقط. الخادم يخزّن ويعيد نصوصاً مشفّرة فقط؛ التشفير وفكّه
 * يحدثان في المتصفح (lib/vault-crypto.ts). لا شيء هنا يستطيع قراءة كلمة مرور.
 */

const b64 = (max: number) => z.string().min(1).max(max).regex(/^[A-Za-z0-9+/]+={0,2}$/, "ترميز غير صالح");
const keysSchema = z.object({
  salt: b64(64),
  iterations: z.number().int().min(100_000).max(10_000_000),
  wrappedKeyPw: b64(128),
  ivPw: b64(32),
  wrappedKeyRec: b64(128),
  ivRec: b64(32),
});
const entrySchema = z.object({
  id: z.string().uuid().optional(),
  ciphertext: b64(200_000),
  iv: b64(32),
});

export type VaultState =
  | { status: "disabled" }
  | { status: "setup" }
  | {
      status: "ready";
      keys: z.infer<typeof keysSchema>;
      entries: { id: string; ciphertext: string; iv: string; updatedAt: string }[];
      events: { action: string; at: string; by: string | null }[];
    };

const isMissingTable = (e: unknown) => (e as { code?: string })?.code === "P2021";

async function logEvent(action: string, userId: string, entryId?: string) {
  await prisma.vaultEvent.create({ data: { action, userId, entryId: entryId ?? null } }).catch(() => {});
}

export async function getVault(): Promise<VaultState> {
  await requireAdministrator();
  try {
    const config = await prisma.vaultConfig.findUnique({ where: { id: "default" } });
    if (!config) return { status: "setup" };
    const [entries, events] = await Promise.all([
      prisma.vaultEntry.findMany({ orderBy: { createdAt: "asc" } }),
      prisma.vaultEvent.findMany({ orderBy: { createdAt: "desc" }, take: 15 }),
    ]);
    const users = await prisma.user.findMany({
      where: { id: { in: [...new Set(events.map((e) => e.userId).filter((x): x is string => !!x))] } },
      select: { id: true, name: true },
    });
    const nameOf = new Map(users.map((u) => [u.id, u.name]));
    return {
      status: "ready",
      keys: {
        salt: config.salt, iterations: config.iterations,
        wrappedKeyPw: config.wrappedKeyPw, ivPw: config.ivPw,
        wrappedKeyRec: config.wrappedKeyRec, ivRec: config.ivRec,
      },
      entries: entries.map((e) => ({ id: e.id, ciphertext: e.ciphertext, iv: e.iv, updatedAt: e.updatedAt.toISOString() })),
      events: events.map((e) => ({ action: e.action, at: e.createdAt.toISOString(), by: e.userId ? (nameOf.get(e.userId) ?? null) : null })),
    };
  } catch (e) {
    if (isMissingTable(e)) return { status: "disabled" };
    throw e;
  }
}

/** إنشاء الخزنة مرة واحدة — يرفض إن كانت موجودة (لا يُستبدل مفتاح خزنة قائمة). */
export async function createVaultConfig(input: z.infer<typeof keysSchema>) {
  const session = await requireAdministrator();
  const keys = keysSchema.parse(input);
  const existing = await prisma.vaultConfig.findUnique({ where: { id: "default" }, select: { id: true } });
  if (existing) return { success: false, message: "الخزنة موجودة بالفعل" };
  await prisma.vaultConfig.create({ data: { id: "default", ...keys } });
  await logEvent("create", session.user.id);
  return { success: true, message: "أُنشئت الخزنة" };
}

/** تغيير كلمة السر الرئيسية: يستبدل التغليف بكلمة السر فقط (مفتاح الاسترداد كما هو). */
export async function changeVaultPassword(input: Pick<z.infer<typeof keysSchema>, "salt" | "iterations" | "wrappedKeyPw" | "ivPw">) {
  const session = await requireAdministrator();
  const data = keysSchema.pick({ salt: true, iterations: true, wrappedKeyPw: true, ivPw: true }).parse(input);
  await prisma.vaultConfig.update({ where: { id: "default" }, data });
  await logEvent("change_password", session.user.id);
  return { success: true, message: "تغيّرت كلمة السر الرئيسية" };
}

export async function recordVaultUnlock(method: "password" | "recovery") {
  const session = await requireAdministrator();
  await logEvent(method === "recovery" ? "unlock_recovery" : "unlock", session.user.id);
}

export async function saveVaultEntry(input: z.infer<typeof entrySchema>) {
  const session = await requireAdministrator();
  const { id, ciphertext, iv } = entrySchema.parse(input);
  const saved = id
    ? await prisma.vaultEntry.update({ where: { id }, data: { ciphertext, iv } })
    : await prisma.vaultEntry.create({ data: { ciphertext, iv } });
  await logEvent(id ? "update" : "add", session.user.id, saved.id);
  return { id: saved.id, updatedAt: saved.updatedAt.toISOString() };
}

export async function deleteVaultEntry(id: string) {
  const session = await requireAdministrator();
  const entryId = z.string().uuid().parse(id);
  await prisma.vaultEntry.delete({ where: { id: entryId } });
  await logEvent("delete", session.user.id, entryId);
  return { success: true };
}
