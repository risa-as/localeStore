-- جداول «الخزنة» (VaultConfig + VaultEntry + VaultEvent) — مطابقة لـ migration 202611300001_vault.
-- آمن للتكرار، وإضافة فقط. شغّله على قاعدة المتجر الذي تريد فيه الخزنة فقط —
-- بدون الجداول تعرض صفحة /admin/vault أنها غير مفعّلة، ولا يتأثر شيء آخر:
--   $env:DATABASE_URL="..."; npx prisma db execute --file scripts/sql/vault.sql

CREATE TABLE IF NOT EXISTS "VaultConfig" (
    "id" TEXT NOT NULL DEFAULT 'default',
    "salt" TEXT NOT NULL,
    "iterations" INTEGER NOT NULL,
    "wrappedKeyPw" TEXT NOT NULL,
    "ivPw" TEXT NOT NULL,
    "wrappedKeyRec" TEXT NOT NULL,
    "ivRec" TEXT NOT NULL,
    "createdAt" TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "VaultConfig_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "VaultEntry" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "ciphertext" TEXT NOT NULL,
    "iv" TEXT NOT NULL,
    "createdAt" TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "VaultEntry_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "VaultEvent" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "action" TEXT NOT NULL,
    "entryId" UUID,
    "userId" UUID,
    "createdAt" TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "VaultEvent_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "VaultEvent_createdAt_idx" ON "VaultEvent"("createdAt");
