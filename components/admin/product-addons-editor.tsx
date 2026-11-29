"use client";

import { Controller, useFieldArray, type Control, type UseFormRegister, type FieldErrors } from "react-hook-form";
import { Plus, Trash2, PackageOpen, ArrowUp, ArrowDown } from "lucide-react";
import { Input } from "../ui/input";
import { Textarea } from "../ui/textarea";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { formatCurrency } from "@/lib/utils";
import { MAX_PRODUCT_ADDONS } from "@/lib/validators";
import type { ProductAddonView } from "@/types";

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * محرر «الإضافات» داخل نموذج المنتج (إنشاء وتعديل): اسم، وصف، كلفة، سعر بيع،
 * مخزون، وتفعيل. يعرض ربح الإضافة والمتبقي من مخزونها مع إشارة «نفدت».
 */
export default function ProductAddonsEditor({
  control,
  register,
  errors,
  watchAddons,
  saved,
  disabled,
}: {
  control: Control<any>;
  register: UseFormRegister<any>;
  errors: FieldErrors<any>;
  watchAddons: { id?: string; price?: string; costPrice?: string; stock?: number | string; isActive?: boolean }[] | undefined;
  /** الإضافات المحفوظة (مع المتبقي) — عند التعديل فقط. */
  saved?: ProductAddonView[];
  disabled?: boolean;
}) {
  const { fields, append, remove, move } = useFieldArray({ control, name: "addons", keyName: "_key" });
  const remainingById = new Map((saved ?? []).map((a) => [a.id, a.remaining]));
  const addonErrors = (errors.addons as any) ?? [];

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div>
          <p className="text-sm font-medium">الإضافات</p>
          <p className="text-xs text-muted-foreground">
            عناصر اختيارية يضيفها الزبون مع المنتج ويختار عددها. سعرها يُضاف للطلب وكلفتها تُخصم في الأرباح.
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={disabled || fields.length >= MAX_PRODUCT_ADDONS}
          onClick={() =>
            append({ name: "", description: "", price: "0", costPrice: "0", stock: 0, isActive: true })
          }
        >
          <Plus className="w-4 h-4" /> إضافة جديدة
        </Button>
      </div>

      {fields.length === 0 ? (
        <div className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground flex flex-col items-center gap-2">
          <PackageOpen className="w-6 h-6" />
          لا توجد إضافات لهذا المنتج.
        </div>
      ) : (
        <div className="space-y-3">
          {fields.map((field, i) => {
            const v = watchAddons?.[i] ?? {};
            const id = (field as any).id as string | undefined;
            const remaining = id ? remainingById.get(id) : undefined;
            const price = Number(v.price) || 0;
            const cost = Number(v.costPrice) || 0;
            const profit = price - cost;
            const err = addonErrors[i] ?? {};
            const soldOut = remaining != null && remaining <= 0;
            return (
              <div key={field._key} className="rounded-lg border bg-card p-3 space-y-3">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2">
                    <span className="w-6 h-6 rounded-md bg-muted text-xs font-bold flex items-center justify-center">
                      {i + 1}
                    </span>
                    {remaining != null && (
                      <span
                        className={`text-[11px] font-medium rounded-full px-2 py-0.5 border ${
                          soldOut
                            ? "border-red-300 bg-red-50 text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-400"
                            : "border-green-300 bg-green-50 text-green-700 dark:border-green-900 dark:bg-green-950/40 dark:text-green-400"
                        }`}
                      >
                        {soldOut ? `نفدت (المتبقي ${remaining})` : `المتبقي ${remaining}`}
                      </span>
                    )}
                    <span
                      className={`text-[11px] font-medium ${profit >= 0 ? "text-green-700 dark:text-green-400" : "text-red-600"}`}
                    >
                      ربح القطعة {formatCurrency(profit)}
                    </span>
                  </div>
                  <div className="flex items-center gap-1">
                    <Controller
                      control={control}
                      name={`addons.${i}.isActive`}
                      render={({ field: f }) => (
                        <label className="flex items-center gap-1.5 text-xs me-2 cursor-pointer">
                          <Checkbox checked={f.value !== false} onCheckedChange={(c) => f.onChange(!!c)} disabled={disabled} />
                          ظاهرة للزبون
                        </label>
                      )}
                    />
                    <Button type="button" variant="ghost" size="icon" className="h-7 w-7" disabled={disabled || i === 0} onClick={() => move(i, i - 1)} aria-label="أعلى">
                      <ArrowUp className="w-3.5 h-3.5" />
                    </Button>
                    <Button type="button" variant="ghost" size="icon" className="h-7 w-7" disabled={disabled || i === fields.length - 1} onClick={() => move(i, i + 1)} aria-label="أسفل">
                      <ArrowDown className="w-3.5 h-3.5" />
                    </Button>
                    <Button type="button" variant="ghost" size="icon" className="h-7 w-7 text-red-600" disabled={disabled} onClick={() => remove(i)} aria-label="حذف الإضافة">
                      <Trash2 className="w-3.5 h-3.5" />
                    </Button>
                  </div>
                </div>

                <div className="grid gap-3 md:grid-cols-2">
                  <div className="space-y-1">
                    <label className="text-xs font-medium">اسم الإضافة</label>
                    <Input placeholder="مثال: شفرات احتياطية (10 قطع)" disabled={disabled} {...register(`addons.${i}.name`)} />
                    {err.name && <p className="text-xs text-red-600">{err.name.message}</p>}
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-medium">الوصف (يظهر للزبون)</label>
                    <Textarea rows={1} className="resize-none min-h-10" placeholder="جملة قصيرة توضّح فائدتها" disabled={disabled} {...register(`addons.${i}.description`)} />
                    {err.description && <p className="text-xs text-red-600">{err.description.message}</p>}
                  </div>
                </div>
                <div className="grid gap-3 grid-cols-3">
                  <div className="space-y-1">
                    <label className="text-xs font-medium">سعر البيع (بالألف)</label>
                    <Input inputMode="decimal" disabled={disabled} {...register(`addons.${i}.price`)} />
                    {err.price && <p className="text-xs text-red-600">{err.price.message}</p>}
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-medium">الكلفة (بالألف)</label>
                    <Input inputMode="decimal" disabled={disabled} {...register(`addons.${i}.costPrice`)} />
                    {err.costPrice && <p className="text-xs text-red-600">{err.costPrice.message}</p>}
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-medium">المخزون المستلَم</label>
                    <Input inputMode="numeric" disabled={disabled} {...register(`addons.${i}.stock`)} />
                    {err.stock && <p className="text-xs text-red-600">{err.stock.message}</p>}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
      <p className="text-[11px] text-muted-foreground">
        المخزون = كل ما استلمته من الإضافة؛ المتبقي يُحسب تلقائياً من الطلبات. نفادها لا يمنع الطلب، ويظهر هنا وفي الطلب كـ«نفدت».
      </p>
    </div>
  );
}
