import { APP_NAME } from "@/lib/constants";
import Image from "next/image";
import Link from "next/link";
import { cookies } from "next/headers";
import Menu from "@/components/shared/header/menu";
import AdminChrome from "./admin-sidebar";
import { getLogoUrl } from "@/lib/get-logo";
import { requireAdmin } from "@/lib/auth-guard";

export default async function AdminLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  const session = await requireAdmin();
  const logoUrl = await getLogoUrl();
  // حالة طي الشريط الجانبي من الكوكي — يُرسم بنفس الحالة بلا وميض عند التحميل.
  const jar = await cookies();
  const collapsed = jar.get("admin-sidebar")?.value === "collapsed";
  const closedGroups = decodeURIComponent(jar.get("admin-sidebar-groups")?.value ?? "").split(",").filter(Boolean);

  return (
    <AdminChrome
      role={session?.user?.role}
      initialCollapsed={collapsed}
      initialClosedGroups={closedGroups}
      brand={
        <Link href="/" className="flex shrink-0 items-center gap-2">
          <Image src={logoUrl} alt={APP_NAME} width={36} height={36} className="rounded-lg" />
          <span className="hidden text-sm font-bold text-foreground/80 sm:block">{APP_NAME}</span>
        </Link>
      }
      menu={<Menu />}
    >
      {/* Page content */}
      <main className="container mx-auto p-4 pt-6 md:p-8 [&:has([data-social-inbox])]:max-w-none [&:has([data-social-inbox])]:p-3 [&:has([data-wa-inbox])]:max-w-none [&:has([data-wa-inbox])]:p-3 [&:has([data-admin-products])]:max-w-none [&:has([data-admin-products])]:p-4 [&:has([data-admin-profit])]:max-w-none [&:has([data-admin-wide])]:max-w-none">
        {children}
      </main>
    </AdminChrome>
  );
}
