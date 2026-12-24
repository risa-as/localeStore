"use client";

import { Minus, PackageX, Plus, Sparkles, Trash2 } from "lucide-react";
import { formatCurrency } from "@/lib/utils";

export type DraftAddon = {
  /** معرّف الصف المحفوظ، أو `new:<addonId>` لإضافة لم تُحفظ بعد. */
  id: string;
  addonId?: string | null;
  name: string;
  qty: number;
  price: number | string;
  soldOut?: boolean;
};
export type AddonOption = { id: string; name: string; price: number; remaining: number };

const MAX_QTY = 99;

/** إضافات منتج داخل شاشة تعديل الطلب: العدد، الحذف، إلحاق إضافة، و«إضافات فقط». */
export default function OrderItemAddons({ addons, options, addonsOnly, disabled, onChange, onAddonsOnlyChange }: {
  addons: DraftAddon[];
  options: AddonOption[];
  addonsOnly: boolean;
  disabled: boolean;
  onChange: (next: DraftAddon[]) => void;
  onAddonsOnlyChange: (value: boolean) => void;
}) {
  const available = options.filter((o) => !addons.some((a) => a.addonId === o.id));
  if (!addons.length && !options.length && !addonsOnly) return null;
  const setQty = (id: string, qty: number) =>
    onChange(addons.map((a) => (a.id === id ? { ...a, qty: Math.min(MAX_QTY, Math.max(1, qty)) } : a)));

  return (
    <div className="w-full space-y-2 rounded-[10px] border border-dashed bg-muted/30 p-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
          <Sparkles className="size-3.5 text-amber-500" aria-hidden="true" /> الإضافات
        </p>
        <label className="flex cursor-pointer items-center gap-1.5 text-xs">
          <input type="checkbox" className="size-3.5 accent-primary" checked={addonsOnly} disabled={disabled}
            onChange={(e) => onAddonsOnlyChange(e.target.checked)} />
          إضافات فقط بدون المنتج
        </label>
      </div>

      {addons.length > 0 && (
        <ul className="space-y-1.5">
          {addons.map((a) => (
            <li key={a.id} className="flex flex-wrap items-center gap-2 rounded-lg border bg-background px-2.5 py-1.5">
              <div className="min-w-0 flex-1 basis-32">
                <p className="break-words text-sm leading-snug">{a.name}</p>
                <p className="text-[11px] leading-5 text-muted-foreground">
                  <bdi>{formatCurrency(Number(a.price))}</bdi> للقطعة
                  {a.soldOut && <span className="font-semibold text-red-600"> · نفدت</span>}
                </p>
              </div>
              <div className="grid h-8 w-24 grid-cols-[1.75rem_minmax(0,1fr)_1.75rem] overflow-hidden rounded-lg border">
                <button type="button" className="grid place-items-center hover:bg-muted disabled:opacity-40" aria-label={`زيادة ${a.name}`}
                  disabled={disabled || a.qty >= MAX_QTY} onClick={() => setQty(a.id, a.qty + 1)}><Plus className="size-3.5" /></button>
                <input type="text" inputMode="numeric" dir="ltr" aria-label={`عدد ${a.name}`} disabled={disabled} value={a.qty}
                  onFocus={(e) => e.target.select()}
                  onChange={(e) => setQty(a.id, parseInt(e.target.value) || 1)}
                  className="w-full min-w-0 border-x bg-transparent text-center text-sm tabular-nums outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring" />
                <button type="button" className="grid place-items-center hover:bg-muted disabled:opacity-40" aria-label={`تقليل ${a.name}`}
                  disabled={disabled || a.qty <= 1} onClick={() => setQty(a.id, a.qty - 1)}><Minus className="size-3.5" /></button>
              </div>
              <bdi className="w-20 text-end text-xs font-semibold tabular-nums">{formatCurrency(Number(a.price) * a.qty)}</bdi>
              <button type="button" disabled={disabled} aria-label={`حذف ${a.name}`} title="حذف الإضافة"
                className="grid size-7 place-items-center rounded-lg text-destructive hover:bg-destructive/10 disabled:opacity-40"
                onClick={() => onChange(addons.filter((x) => x.id !== a.id))}><Trash2 className="size-3.5" /></button>
            </li>
          ))}
        </ul>
      )}

      {available.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {available.map((o) => (
            <button key={o.id} type="button" disabled={disabled}
              className="inline-flex items-center gap-1 rounded-full border bg-background px-2.5 py-1 text-xs hover:border-primary/40 hover:bg-primary/5 disabled:opacity-40"
              onClick={() => onChange([...addons, { id: `new:${o.id}`, addonId: o.id, name: o.name, qty: 1, price: o.price, soldOut: o.remaining <= 0 }])}>
              <Plus className="size-3" aria-hidden="true" /> {o.name}
              <bdi className="text-muted-foreground">{formatCurrency(o.price)}</bdi>
              {o.remaining <= 0 && <span className="font-semibold text-red-600">نفدت</span>}
            </button>
          ))}
        </div>
      )}

      {addonsOnly && (
        <p className={`flex items-center gap-1.5 text-xs ${addons.length ? "text-sky-700 dark:text-sky-400" : "text-amber-700 dark:text-amber-400"}`}>
          <PackageX className="size-3.5 shrink-0" aria-hidden="true" />
          {addons.length ? "المنتج نفسه لن يُرسل ولن يُحسب سعره." : "اختر إضافة واحدة على الأقل."}
        </p>
      )}
    </div>
  );
}
