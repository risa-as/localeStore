-- جداول «بيع الجملة» (ProductWholesalePrice + WholesaleOrder + WholesalePayment) — مطابقة لـ migration 202612010001_wholesale.
-- آمن للتكرار، وإضافة فقط. شغّله على قاعدة كل متجر قبل رفع الكود إليه: صفحة الجملة
-- وصفحة الأرباح وصفحة الطلبات وصفحة التسويق تعتمد عليه.
--   $env:DATABASE_URL="..."; npx prisma db execute --file scripts/sql/wholesale.sql

CREATE TABLE IF NOT EXISTS "ProductWholesalePrice" (
    "productId" UUID NOT NULL,
    "price" DECIMAL(12,2) NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ProductWholesalePrice_pkey" PRIMARY KEY ("productId")
);

CREATE TABLE IF NOT EXISTS "WholesaleOrder" (
    "orderId" UUID NOT NULL,
    "requestId" UUID NOT NULL,
    "traderName" TEXT NOT NULL,
    "traderPhone" TEXT NOT NULL,
    "note" TEXT,
    "createdBy" UUID,
    "createdAt" TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "WholesaleOrder_pkey" PRIMARY KEY ("orderId")
);

CREATE TABLE IF NOT EXISTS "WholesalePayment" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "orderId" UUID NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "paidAt" TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "note" TEXT,
    "createdBy" UUID,
    "createdAt" TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "WholesalePayment_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "WholesaleOrder_requestId_key" ON "WholesaleOrder"("requestId");
CREATE INDEX IF NOT EXISTS "WholesaleOrder_traderPhone_idx" ON "WholesaleOrder"("traderPhone");
CREATE INDEX IF NOT EXISTS "WholesaleOrder_createdAt_idx" ON "WholesaleOrder"("createdAt");
CREATE INDEX IF NOT EXISTS "WholesalePayment_orderId_idx" ON "WholesalePayment"("orderId");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ProductWholesalePrice_productId_fkey') THEN
    ALTER TABLE "ProductWholesalePrice" ADD CONSTRAINT "ProductWholesalePrice_productId_fkey"
      FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'WholesaleOrder_orderId_fkey') THEN
    ALTER TABLE "WholesaleOrder" ADD CONSTRAINT "WholesaleOrder_orderId_fkey"
      FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'WholesalePayment_orderId_fkey') THEN
    ALTER TABLE "WholesalePayment" ADD CONSTRAINT "WholesalePayment_orderId_fkey"
      FOREIGN KEY ("orderId") REFERENCES "WholesaleOrder"("orderId") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
