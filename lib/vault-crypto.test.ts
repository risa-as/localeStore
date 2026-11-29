/** @jest-environment node */
import {
  createVault, decryptItem, encryptItem, formatRecoveryKey, generatePassword,
  rewrapWithPassword, unlockWithPassword, unlockWithRecovery, type VaultItem,
} from "./vault-crypto";

const IT = 1_000; // سريع للاختبار — الإنتاج 600k
const item: VaultItem = { title: "فيسبوك المتجر", category: "تواصل", username: "shop@example.com", password: "s3cret!", url: "https://facebook.com", notes: "ملاحظة" };

it("round-trips an item with the master password and rejects a wrong one", async () => {
  const { keys, dek } = await createVault("كلمة سر رئيسية طويلة", IT);
  const box = await encryptItem(dek, item);
  expect(box.ciphertext).not.toContain("s3cret");
  const again = await unlockWithPassword(keys, "كلمة سر رئيسية طويلة");
  expect(await decryptItem(again, box.ciphertext, box.iv)).toEqual(item);
  await expect(unlockWithPassword(keys, "خطأ")).rejects.toThrow("غير صحيحة");
});

it("recovers with the recovery key (any spacing/case) and re-wraps with a new password", async () => {
  const { keys, dek, recoveryKey } = await createVault("old password 123", IT);
  expect(recoveryKey).toMatch(/^([0-9A-Z]{4}-){12}[0-9A-Z]{4}$/);
  const box = await encryptItem(dek, item);
  const viaRec = await unlockWithRecovery(keys, recoveryKey.toLowerCase().replace(/-/g, " "));
  const next = { ...keys, ...(await rewrapWithPassword(viaRec, "new password 456", IT)) };
  const viaNew = await unlockWithPassword(next, "new password 456");
  expect(await decryptItem(viaNew, box.ciphertext, box.iv)).toEqual(item);
  await expect(unlockWithPassword(next, "old password 123")).rejects.toThrow();
  await expect(unlockWithRecovery(keys, "AAAA-BBBB")).rejects.toThrow("غير صالح");
});

it("uses a fresh IV per encryption and generates strong passwords", async () => {
  const { dek } = await createVault("another long pass", IT);
  const a = await encryptItem(dek, item);
  const b = await encryptItem(dek, item);
  expect(a.iv).not.toBe(b.iv);
  expect(a.ciphertext).not.toBe(b.ciphertext);
  const p = generatePassword(24);
  expect(p).toHaveLength(24);
  expect(formatRecoveryKey(new Uint8Array(32))).toBe("0000-0000-0000-0000-0000-0000-0000-0000-0000-0000-0000-0000-0000");
});
