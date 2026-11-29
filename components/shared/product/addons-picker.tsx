"use client";

import { Check, Minus, Plus, Sparkles } from "lucide-react";
import { formatCurrency } from "@/lib/utils";
import type { ProductAddonView } from "@/types";

const MAX_ADDON_QTY = 99;

/**
 * «أضف إلى طلبك» — بطاقات الإضافات في نموذج الطلب السريع.
 * الضغط على البطاقة يضيفها (عدد 1)، ثم يختار الزبون العدد بـ − / +.
 */
export function AddonsPicker({
  addons,
  value,
  onChange,
  disabled,
}: {
  addons: ProductAddonView[];
  value: Record<string, number>;
  onChange: (next: Record<string, number>) => void;
  disabled?: boolean;
}) {
  const setQty = (id: string, qty: number) => {
    const next = { ...value };
    if (qty <= 0) delete next[id];
    else next[id] = Math.min(MAX_ADDON_QTY, qty);
    onChange(next);
  };

  return (
    <div className="space-y-3">
      <div className="flex items-end justify-between gap-2 px-1">
        <p className="text-xs font-bold uppercase tracking-widest text-slate-500 flex items-center gap-1.5">
          <Sparkles className="w-3.5 h-3.5 text-amber-500" />
          أضف إلى طلبك
        </p>
        <span className="text-[11px] text-slate-400">اختياري</span>
      </div>

      <div className="space-y-2.5">
        {addons.map((addon) => {
          const qty = value[addon.id] ?? 0;
          const selected = qty > 0;
          const price = Number(addon.price);
          return (
            <div
              key={addon.id}
              role="button"
              tabIndex={0}
              aria-pressed={selected}
              onClick={() => !disabled && !selected && setQty(addon.id, 1)}
              onKeyDown={(e) => {
                if ((e.key === "Enter" || e.key === " ") && !disabled) {
                  e.preventDefault();
                  setQty(addon.id, selected ? 0 : 1);
                }
              }}
              className={`relative rounded-2xl border-2 p-4 transition-all duration-200 cursor-pointer select-none ${
                selected
                  ? "border-slate-900 bg-white shadow-lg shadow-slate-900/10"
                  : "border-transparent bg-white/60 shadow-sm hover:bg-white hover:border-slate-200"
              } ${disabled ? "opacity-60 cursor-not-allowed" : ""}`}
            >
              <div className="flex items-start gap-3">
                {/* مؤشر الاختيار */}
                <span
                  className={`mt-0.5 w-6 h-6 shrink-0 rounded-full border-2 flex items-center justify-center transition-colors ${
                    selected ? "bg-slate-900 border-slate-900 text-white" : "border-slate-300 bg-white"
                  }`}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (!disabled) setQty(addon.id, selected ? 0 : 1);
                  }}
                  aria-hidden
                >
                  {selected && <Check className="w-3.5 h-3.5" strokeWidth={3} />}
                </span>

                <div className="min-w-0 flex-1">
                  <div className="flex items-start justify-between gap-3">
                    <p className="font-bold text-slate-900 leading-snug">{addon.name}</p>
                    <span className="shrink-0 rounded-full bg-amber-100 text-amber-900 px-2.5 py-1 text-xs font-bold whitespace-nowrap">
                      + {formatCurrency(price)}
                    </span>
                  </div>
                  {addon.description && (
                    <p className="mt-1 text-sm leading-relaxed text-slate-500">{addon.description}</p>
                  )}

                  {selected && (
                    <div className="mt-3 flex items-center justify-between gap-3">
                      <div className="flex items-center gap-1 rounded-xl bg-slate-100 p-1">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setQty(addon.id, qty - 1);
                          }}
                          disabled={disabled}
                          className="w-8 h-8 rounded-lg bg-white text-slate-700 shadow-sm flex items-center justify-center hover:bg-slate-50"
                          aria-label={`إنقاص ${addon.name}`}
                        >
                          <Minus className="w-4 h-4" />
                        </button>
                        <span className="min-w-8 text-center font-bold text-slate-900 tabular-nums">{qty}</span>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setQty(addon.id, qty + 1);
                          }}
                          disabled={disabled || qty >= MAX_ADDON_QTY}
                          className="w-8 h-8 rounded-lg bg-white text-slate-700 shadow-sm flex items-center justify-center hover:bg-slate-50"
                          aria-label={`زيادة ${addon.name}`}
                        >
                          <Plus className="w-4 h-4" />
                        </button>
                      </div>
                      <span className="text-sm font-bold text-slate-900 tabular-nums">
                        {formatCurrency(price * qty)}
                      </span>
                    </div>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** ملخص السعر الحي عند وجود إضافات: المنتج + الإضافات + التوصيل = الإجمالي. */
export function OrderSummary({
  productLabel,
  productTotal,
  addonsTotal,
  shipping,
}: {
  productLabel: string;
  productTotal: number;
  addonsTotal: number;
  shipping: number;
}) {
  const row = "flex items-center justify-between text-sm";
  return (
    <div className="rounded-2xl bg-white/60 p-4 shadow-sm space-y-2">
      <div className={row}>
        <span className="text-slate-500">{productLabel}</span>
        <span className="font-medium text-slate-900 tabular-nums">{formatCurrency(productTotal)}</span>
      </div>
      {addonsTotal > 0 && (
        <div className={row}>
          <span className="text-slate-500">الإضافات</span>
          <span className="font-medium text-slate-900 tabular-nums">+ {formatCurrency(addonsTotal)}</span>
        </div>
      )}
      <div className={row}>
        <span className="text-slate-500">التوصيل</span>
        <span className="font-medium text-slate-900 tabular-nums">{formatCurrency(shipping)}</span>
      </div>
      <div className="flex items-center justify-between border-t border-slate-200 pt-2">
        <span className="font-bold text-slate-900">الإجمالي</span>
        <span className="text-lg font-black text-slate-900 tabular-nums">
          {formatCurrency(productTotal + addonsTotal + shipping)}
        </span>
      </div>
    </div>
  );
}
