import { auth } from "@/auth";
import { redirect } from "next/navigation";
import { Metadata } from "next";
import { KeyRound } from "lucide-react";
import { getVault } from "@/lib/actions/vault.actions";
import VaultClient from "@/components/admin/vault/vault-client";

export const metadata: Metadata = { title: "الخزنة" };
export const dynamic = "force-dynamic";

export default async function VaultPage() {
  const session = await auth();
  if (session?.user?.role !== "admin") redirect("/unauthorized");
  const state = await getVault();

  return (
    <div className="w-full min-w-0 space-y-6">
      <div className="flex items-center gap-3">
        <div className="rounded-lg bg-primary/10 p-2">
          <KeyRound className="h-6 w-6 text-primary" />
        </div>
        <div>
          <h1 className="text-2xl font-bold">الخزنة</h1>
          <p className="text-sm text-muted-foreground">
            حساباتك وكلمات مرورها — مشفّرة في متصفحك بكلمة سر رئيسية لا يعرفها الخادم.
          </p>
        </div>
      </div>
      <VaultClient initial={state} />
    </div>
  );
}
