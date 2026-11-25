"use client";

import "./marketing-effects.css";

/**
 * عناصر مشتركة لتبويبات صفحة التسويق — نفس لغة بطاقات «الأداء»:
 * شريط علوي ملوّن، مفاتيح مقسّمة، وحالات فارغة بأيقونة في دائرة.
 */

/**
 * الشريط العلوي يغطّي إطار البطاقة (هامش ‎-1px) فيصبح هو الحافة العليا نفسها —
 * مستقيماً من الطرف إلى الطرف بلا خطوط الإطار الجانبية حوله.
 */
export const STRIPE_EDGE = { margin: "-1px -1px 0" } as const;

/** بطاقة قسم بشريط علوي وعنوان بأيقونة داخل مربع ملوّن. */
export function MarketingSection({
  icon,
  title,
  description,
  stripe = "bg-primary/70",
  action,
  children,
}: {
  icon: React.ReactNode;
  title: string;
  description?: string;
  stripe?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="mk-edge-xl border bg-card">
      <div className={`h-1 ${stripe}`} style={STRIPE_EDGE} />
      <div className="p-4 space-y-3">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-8 h-8 rounded-lg bg-primary/10 text-primary flex items-center justify-center shrink-0">
              {icon}
            </span>
            <div className="min-w-0">
              <h3 className="text-sm font-semibold leading-tight">{title}</h3>
              {description && (
                <p className="text-[11px] text-muted-foreground mt-0.5">{description}</p>
              )}
            </div>
          </div>
          {action}
        </div>
        {children}
      </div>
    </div>
  );
}

/** حاوية مفتاح مقسّم — الأزرار بداخلها SegButton. */
export function Segmented({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <div className={`flex flex-wrap gap-1 rounded-lg bg-muted/60 p-1 ${className}`}>{children}</div>;
}

/** زر داخل المفتاح المقسّم — المختار يبرز كبطاقة فوق الخلفية. */
export function SegButton({
  on,
  onClick,
  disabled,
  className = "",
  children,
}: {
  on: boolean;
  onClick: () => void;
  disabled?: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-pressed={on}
      className={`h-8 px-3 rounded-md text-xs sm:text-sm font-medium inline-flex items-center justify-center gap-1.5 transition-all disabled:opacity-50 disabled:cursor-not-allowed ${
        on
          ? "bg-background text-foreground shadow-sm ring-1 ring-border"
          : "text-muted-foreground hover:text-foreground hover:bg-background/60"
      } ${className}`}
    >
      {children}
    </button>
  );
}

/** حالة فارغة: إطار منقّط وأيقونة في دائرة. */
export function MarketingEmpty({
  icon,
  title,
  children,
}: {
  icon: React.ReactNode;
  title: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="rounded-xl border border-dashed bg-card px-6 py-10 text-center space-y-2">
      <span className="w-12 h-12 mx-auto rounded-full bg-muted text-muted-foreground flex items-center justify-center">
        {icon}
      </span>
      <p className="font-semibold">{title}</p>
      {children && <p className="text-sm text-muted-foreground">{children}</p>}
    </div>
  );
}

/** تنبيه بشريط جانبي ملوّن (تحذير أو نجاح أو خطأ). */
export function MarketingNotice({
  tone,
  icon,
  children,
}: {
  tone: "warn" | "ok" | "error" | "info";
  icon?: React.ReactNode;
  children: React.ReactNode;
}) {
  const cls = {
    warn: "border-amber-300 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300",
    ok: "border-green-300 dark:border-green-900 bg-green-50 dark:bg-green-950/30 text-green-800 dark:text-green-300",
    error: "border-red-300 dark:border-red-900 bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-400",
    info: "border-border bg-muted/40 text-muted-foreground",
  }[tone];
  return (
    <div className={`rounded-lg border p-3 text-xs flex items-start gap-2 ${cls}`}>
      {icon && <span className="mt-0.5 shrink-0">{icon}</span>}
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}
