import { auth } from "@/auth";
import { redirect } from "next/navigation";
import { Metadata } from "next";
import { Handshake } from "lucide-react";
import { getWholesaleOrders, getWholesaleProducts } from "@/lib/actions/wholesale.actions";
import WholesaleClient from "@/components/admin/wholesale/wholesale-client";

export const metadata: Metadata = { title: "بيع الجملة" };
export const dynamic = "force-dynamic";

export default async function WholesalePage() {
  const session = await auth();
  if (session?.user?.role !== "admin") redirect("/unauthorized");
  const [products, sales] = await Promise.all([getWholesaleProducts(), getWholesaleOrders()]);

  return (
    <div className="w-full min-w-0 space-y-6" data-admin-wide>
      <div className="flex items-center gap-3">
        <div className="rounded-lg bg-primary/10 p-2">
          <Handshake className="h-6 w-6 text-primary" />
        </div>
        <div>
          <h1 className="text-2xl font-bold">بيع الجملة</h1>
          <p className="text-sm text-muted-foreground">
            بيع للتجار بأسعار الجملة — يُخصم من المخزون بكلفة الدفعات الحقيقية، ويظهر في الأرباح منفصلاً وبلا إعلانات.
          </p>
        </div>
      </div>
      {!products.ok || !sales.ok ? (
        <div className="rounded-xl border border-red-300 bg-red-50 p-4 text-sm text-red-700">
          {(!products.ok && products.message) || (!sales.ok && sales.message)}
          <p className="mt-1 text-xs">إن كانت جداول الجملة غير موجودة في هذه القاعدة: شغّل scripts/sql/wholesale.sql</p>
        </div>
      ) : (
        <WholesaleClient products={products.data} initialSales={sales.data} />
      )}
    </div>
  );
}
