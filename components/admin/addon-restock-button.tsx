"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Loader2, PackagePlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { restockAddon } from "@/lib/actions/addon.actions";
import { restockedAddonCost } from "@/lib/addon-cost";
import { cn, formatCurrency } from "@/lib/utils";

export type RestockAddon = { id: string; name: string; remaining: number; costPrice: number; price: number };

const num = (s: string) => (s.trim() === "" ? NaN : Number(s));

/** زر «توريد» لإضافة واحدة: كمية جديدة بكلفتها، وسعر بيع جديد اختياري. */
export default function AddonRestockButton({ addon, productName, className }: { addon: RestockAddon; productName: string; className?: string }) {
  const router = useRouter();
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [qty, setQty] = useState("");
  const [unitCost, setUnitCost] = useState(String(addon.costPrice));
  const [price, setPrice] = useState(String(addon.price));
  const [pending, start] = useTransition();

  const q = num(qty);
  const c = num(unitCost);
  const p = num(price);
  const valid = Number.isInteger(q) && q > 0 && c >= 0 && p >= 0;
  const newCost = valid ? restockedAddonCost(addon.remaining, addon.costPrice, q, c) : null;
  const priceChanged = valid && p !== addon.price;

  const reset = () => { setQty(""); setUnitCost(String(addon.costPrice)); setPrice(String(addon.price)); };

  const submit = () =>
    start(async () => {
      const res = await restockAddon({ addonId: addon.id, qty: q, unitCost: c, price: priceChanged ? p : undefined });
      if (!res.success) {
        toast({ variant: "destructive", description: res.message });
        return;
      }
      toast({ description: `وُرّدت ${q} من «${addon.name}» — المتبقي الآن ${res.remaining}` });
      setOpen(false);
      reset();
      router.refresh();
    });

  return (
    <Dialog open={open} onOpenChange={(v) => { setOpen(v); if (!v) reset(); }}>
      <DialogTrigger asChild>
        <button
          type="button"
          className={cn("ms-1 inline-flex items-center gap-0.5 rounded-md border border-primary/20 bg-primary/5 px-1.5 py-px align-middle text-[10px] font-semibold text-primary transition hover:bg-primary/10", className)}
          aria-label={`توريد ${addon.name}`}
        >
          <PackagePlus className="h-3 w-3" aria-hidden="true" /> توريد
        </button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md" dir="rtl">
        <DialogHeader className="text-start">
          <DialogTitle>توريد «{addon.name}»</DialogTitle>
          <DialogDescription>
            {productName} — المتبقي الآن{" "}
            <b className={addon.remaining <= 0 ? "text-red-600" : "text-foreground"}>{addon.remaining}</b>
            {" "}بكلفة {formatCurrency(addon.costPrice)} للقطعة.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-3">
          <div className="grid gap-1.5">
            <Label htmlFor={`rq-${addon.id}`}>الكمية الواردة</Label>
            <Input id={`rq-${addon.id}`} inputMode="numeric" value={qty} onChange={(e) => setQty(e.target.value)} placeholder="مثلاً 50" autoFocus />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-1.5">
              <Label htmlFor={`rc-${addon.id}`}>كلفة القطعة الجديدة (بالألف)</Label>
              <Input id={`rc-${addon.id}`} inputMode="decimal" value={unitCost} onChange={(e) => setUnitCost(e.target.value)} />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor={`rp-${addon.id}`}>سعر البيع للزبون (بالألف)</Label>
              <Input id={`rp-${addon.id}`} inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} />
            </div>
          </div>

          {valid && newCost !== null && (
            <div className="space-y-1.5 rounded-lg border bg-muted/40 p-3 text-sm">
              <Line label="المتبقي بعد التوريد" value={String(addon.remaining + q)} />
              <Line
                label="الكلفة المعتمدة للقطعة"
                value={formatCurrency(newCost)}
                hint={addon.remaining > 0 && c !== addon.costPrice ? `متوسط ${addon.remaining} قديمة و${q} جديدة` : undefined}
              />
              <Line
                label="سعر البيع"
                value={formatCurrency(p)}
                hint={priceChanged ? `بدلاً من ${formatCurrency(addon.price)}` : "بلا تغيير"}
              />
              <Line
                label="ربح القطعة"
                value={formatCurrency(Math.round((p - newCost) * 100) / 100)}
                tone={p - newCost < 0 ? "text-red-600" : "text-emerald-700 dark:text-emerald-400"}
              />
              <p className="pt-1 text-[11px] leading-5 text-muted-foreground">
                الطلبات السابقة تبقى بكلفتها وسعرها وقت الطلب؛ التغيير يسري على الطلبات الجديدة فقط.
              </p>
            </div>
          )}
        </div>

        <DialogFooter className="gap-2 sm:justify-start">
          <Button type="button" onClick={submit} disabled={!valid || pending}>
            {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <PackagePlus className="h-4 w-4" />} تسجيل التوريد
          </Button>
          <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={pending}>إلغاء</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Line({ label, value, hint, tone }: { label: string; value: string; hint?: string; tone?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <span className="text-muted-foreground">
        {label}
        {hint && <span className="ms-1 text-[11px]">({hint})</span>}
      </span>
      <span className={`font-semibold tabular-nums ${tone ?? ""}`}>{value}</span>
    </div>
  );
}
