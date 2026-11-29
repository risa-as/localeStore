-- جداول «الإضافات» (ProductAddon + OrderItemAddon) — مطابقة لـ migration 202611290001_product_addons.
-- آمن للتشغيل أكثر من مرة، وإضافة فقط. يُشغَّل على كل قاعدة قبل رفع الكود إليها:
--   $env:DATABASE_URL="..."; npx prisma db execute --file scripts/sql/product-addons.sql

CREATE TABLE IF NOT EXISTS "ProductAddon" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "productId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "price" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "costPrice" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "stock" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ProductAddon_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "OrderItemAddon" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "orderId" UUID NOT NULL,
    "productId" UUID NOT NULL,
    "addonId" UUID,
    "name" TEXT NOT NULL,
    "price" DECIMAL(12,2) NOT NULL,
    "costPrice" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "qty" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "OrderItemAddon_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "ProductAddon_productId_idx" ON "ProductAddon"("productId");
CREATE INDEX IF NOT EXISTS "OrderItemAddon_orderId_idx" ON "OrderItemAddon"("orderId");
CREATE INDEX IF NOT EXISTS "OrderItemAddon_addonId_idx" ON "OrderItemAddon"("addonId");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ProductAddon_productId_fkey') THEN
    ALTER TABLE "ProductAddon" ADD CONSTRAINT "ProductAddon_productId_fkey"
      FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'OrderItemAddon_orderId_productId_fkey') THEN
    ALTER TABLE "OrderItemAddon" ADD CONSTRAINT "OrderItemAddon_orderId_productId_fkey"
      FOREIGN KEY ("orderId", "productId") REFERENCES "OrderItem"("orderId", "productId") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'OrderItemAddon_addonId_fkey') THEN
    ALTER TABLE "OrderItemAddon" ADD CONSTRAINT "OrderItemAddon_addonId_fkey"
      FOREIGN KEY ("addonId") REFERENCES "ProductAddon"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;
