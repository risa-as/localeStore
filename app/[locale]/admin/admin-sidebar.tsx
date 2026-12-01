"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { createContext, useContext, useState } from "react";
import { useTranslations } from "next-intl";
import {
  BadgePercent, ChartColumn, ChevronDown, ClipboardList, Handshake, Inbox, KeyRound, Layers, LayoutDashboard,
  ListChecks, Megaphone, Menu as MenuIcon, MessageSquareText, Package, PanelRightClose, PanelRightOpen,
  ReceiptText, Settings, Ship, Tags, TrendingUp, Truck, UsersRound, type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Sheet, SheetContent, SheetTitle, SheetDescription } from "@/components/ui/sheet";

type NavLink = { title: string; href: string; icon: LucideIcon; adminOnly?: boolean };
type NavGroup = { id: string; title: string; links: NavLink[] };

/** صفحات لوحة الإدارة مقسّمة حسب العمل. */
function useGroups(role?: string): NavGroup[] {
  const t = useTranslations("Admin");
  const groups: NavGroup[] = [
    { id: "home", title: "الرئيسية", links: [
      { title: t("overview"), href: "/admin/overview", icon: LayoutDashboard, adminOnly: true },
    ] },
    { id: "sales", title: "المبيعات والطلبات", links: [
      { title: t("orders"), href: "/admin/orders", icon: ClipboardList },
      { title: "المتابعة", href: "/admin/follow-up", icon: ListChecks },
      { title: "بيع الجملة", href: "/admin/wholesale", icon: Handshake, adminOnly: true },
    ] },
    { id: "customers", title: "التواصل مع الزبائن", links: [
      { title: t("chats"), href: "/admin/chats", icon: MessageSquareText },
      { title: "رسائل الصفحات", href: "/admin/social-inbox", icon: Inbox, adminOnly: true },
    ] },
    { id: "catalog", title: "المنتجات والمخزون", links: [
      { title: t("products"), href: "/admin/products", icon: Package },
      { title: t("categories"), href: "/admin/categories", icon: Tags },
      { title: t("batches"), href: "/admin/batches", icon: Layers, adminOnly: true },
      { title: "الاستيراد", href: "/admin/imports", icon: Ship, adminOnly: true },
    ] },
    { id: "marketing", title: "التسويق", links: [
      { title: t("marketing"), href: "/admin/marketing", icon: Megaphone, adminOnly: true },
    ] },
    { id: "finance", title: "المالية والتقارير", links: [
      { title: t("profitAnalysis"), href: "/admin/profit", icon: TrendingUp, adminOnly: true },
      { title: t("expenses"), href: "/admin/expenses", icon: ReceiptText, adminOnly: true },
      { title: t("modonStats"), href: "/admin/modon-stats", icon: ChartColumn, adminOnly: true },
    ] },
    { id: "settings", title: "الإعدادات والإدارة", links: [
      { title: t("shippingSettings"), href: "/admin/shipping-settings", icon: Truck, adminOnly: true },
      { title: t("dealSettings"), href: "/admin/deal-settings", icon: BadgePercent, adminOnly: true },
      { title: t("siteSettings"), href: "/admin/site-settings", icon: Settings, adminOnly: true },
      { title: t("users"), href: "/admin/users", icon: UsersRound, adminOnly: true },
      { title: "الخزنة", href: "/admin/vault", icon: KeyRound, adminOnly: true },
    ] },
  ];
  return groups
    .map((g) => ({ ...g, links: g.links.filter((l) => !l.adminOnly || role === "admin") }))
    .filter((g) => g.links.length > 0);
}

const COLLAPSED_COOKIE = "admin-sidebar";
export const CLOSED_GROUPS_COOKIE = "admin-sidebar-groups";
const setCookie = (name: string, value: string) => {
  document.cookie = `${name}=${encodeURIComponent(value)}; path=/; max-age=31536000; samesite=lax`;
};

// المجموعات المطويّة — مشتركة بين الشريط الجانبي ودرج الهاتف، ومحفوظة في كوكي.
const ClosedGroups = createContext<{ closed: string[]; toggle: (id: string) => void }>({ closed: [], toggle: () => {} });
const useClosedGroups = () => useContext(ClosedGroups);

function NavList({ groups, collapsed, onNavigate }: { groups: NavGroup[]; collapsed: boolean; onNavigate?: () => void }) {
  const pathname = usePathname();
  const { closed, toggle } = useClosedGroups();
  const isActive = (href: string) => pathname.includes(href);

  return (
    <nav aria-label="أقسام لوحة الإدارة" className={cn("flex flex-col py-3", collapsed ? "gap-2 px-2" : "gap-1 px-3")}>
      {groups.map((group, index) => {
        // المجموعة التي فيها الصفحة الحالية تبقى مفتوحة دائماً.
        const hasActive = group.links.some((l) => isActive(l.href));
        const open = collapsed || hasActive || !closed.includes(group.id);
        return (
          <div key={group.id} className={cn(index > 0 && collapsed && "border-t pt-2")}>
            {!collapsed && (
              <button
                type="button"
                onClick={() => toggle(group.id)}
                aria-expanded={open}
                className="flex w-full items-center justify-between rounded-md px-2 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground hover:text-foreground"
              >
                {group.title}
                <ChevronDown className={cn("size-3.5 transition-transform", !open && "-rotate-90 rtl:rotate-90")} aria-hidden="true" />
              </button>
            )}
            {open && (
              <ul className="space-y-0.5">
                {group.links.map((link) => {
                  const active = isActive(link.href);
                  const Icon = link.icon;
                  return (
                    <li key={link.href}>
                      <Link
                        href={link.href}
                        onClick={onNavigate}
                        title={collapsed ? link.title : undefined}
                        aria-current={active ? "page" : undefined}
                        className={cn(
                          "flex items-center gap-2.5 rounded-lg text-sm font-medium transition-colors",
                          collapsed ? "justify-center p-2.5" : "px-2.5 py-2",
                          active
                            ? "bg-primary text-primary-foreground shadow-sm"
                            : "text-muted-foreground hover:bg-muted hover:text-foreground",
                        )}
                      >
                        <Icon aria-hidden="true" className="size-4 shrink-0" />
                        {collapsed ? <span className="sr-only">{link.title}</span> : <span className="truncate">{link.title}</span>}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        );
      })}
    </nav>
  );
}

/**
 * هيكل لوحة الإدارة: شريط علوي (الشعار، زر الشريط الجانبي، القائمة) + شريط جانبي
 * بمجموعات قابلة للطي. على الشاشات الكبيرة يُطوى إلى أيقونات (يُحفظ في كوكي ليُرسم
 * بنفس الحالة من الخادم بلا وميض)، وعلى الهاتف يفتح كدرج جانبي.
 */
export default function AdminChrome({
  role, initialCollapsed, initialClosedGroups, brand, menu, children,
}: {
  role?: string;
  initialCollapsed: boolean;
  initialClosedGroups: string[];
  brand: React.ReactNode;
  menu: React.ReactNode;
  children: React.ReactNode;
}) {
  const groups = useGroups(role);
  const [collapsed, setCollapsed] = useState(initialCollapsed);
  const [closed, setClosed] = useState(initialClosedGroups);
  const toggleGroup = (id: string) =>
    setClosed((prev) => {
      const next = prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id];
      setCookie(CLOSED_GROUPS_COOKIE, next.join(","));
      return next;
    });
  const [mobileOpen, setMobileOpen] = useState(false);

  const toggleCollapsed = () =>
    setCollapsed((v) => {
      const next = !v;
      setCookie(COLLAPSED_COOKIE, next ? "collapsed" : "open");
      return next;
    });

  return (
    <ClosedGroups.Provider value={{ closed, toggle: toggleGroup }}>
    <div className="flex min-h-screen flex-col">
      <header className="sticky top-0 z-50 w-full border-b bg-background/95 shadow-sm backdrop-blur supports-[backdrop-filter]:bg-background/60">
        <div className="flex h-14 items-center gap-3 px-3 sm:px-4">
          {/* الهاتف: فتح الدرج */}
          <button type="button" onClick={() => setMobileOpen(true)} aria-label="فتح القائمة"
            className="grid size-9 place-items-center rounded-lg border text-muted-foreground hover:bg-muted hover:text-foreground lg:hidden">
            <MenuIcon className="size-4" />
          </button>
          {/* الشاشات الكبيرة: طي/فتح الشريط الجانبي */}
          <button type="button" onClick={toggleCollapsed} aria-label={collapsed ? "فتح الشريط الجانبي" : "طي الشريط الجانبي"}
            title={collapsed ? "فتح الشريط الجانبي" : "طي الشريط الجانبي"}
            className="hidden size-9 place-items-center rounded-lg border text-muted-foreground hover:bg-muted hover:text-foreground lg:grid">
            {collapsed ? <PanelRightOpen className="size-4" /> : <PanelRightClose className="size-4" />}
          </button>
          {brand}
          <div className="flex-1" />
          <div className="flex shrink-0 items-center gap-2">{menu}</div>
        </div>
      </header>

      <div className="flex flex-1">
        <aside
          className={cn(
            "sticky top-14 hidden h-[calc(100vh-3.5rem)] shrink-0 overflow-y-auto border-e bg-card/50 transition-[width] duration-200 lg:block",
            collapsed ? "w-16" : "w-60",
          )}
        >
          <NavList groups={groups} collapsed={collapsed} />
        </aside>

        <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
          <SheetContent side="right" className="w-72 overflow-y-auto p-0" dir="rtl">
            <SheetTitle className="sr-only">أقسام لوحة الإدارة</SheetTitle>
            <SheetDescription className="sr-only">التنقل بين صفحات الإدارة</SheetDescription>
            <div className="border-b py-3 pe-4 ps-14">{brand}</div>
            <NavList groups={groups} collapsed={false} onNavigate={() => setMobileOpen(false)} />
          </SheetContent>
        </Sheet>

        <div className="min-w-0 flex-1">{children}</div>
      </div>
    </div>
    </ClosedGroups.Provider>
  );
}
