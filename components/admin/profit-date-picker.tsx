"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState, useTransition } from "react";
import { CalendarDays, ChevronDown, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { activePreset, periodLength, periodPresets, shortDate, type Period } from "@/lib/period-presets";

/** فترة التقرير: أزرار جاهزة تُطبَّق فوراً، وزر يعرض الفترة الحالية ويفتح فترة مخصصة. */
export default function ProfitDatePicker({ from: shownFrom, to: shownTo, today }: Period & {
  /** تاريخ اليوم في العراق من الخادم، حتى لا يختلف بتوقيت جهاز المستخدم. */
  today: string;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [open, setOpen] = useState(false);
  const [from, setFrom] = useState(shownFrom);
  const [to, setTo] = useState(shownTo);
  const [pending, startTransition] = useTransition();

  const presets = periodPresets(today);
  const active = activePreset(presets, { from: shownFrom, to: shownTo });
  const valid = !!from && !!to && from <= to;

  const apply = (period: Period) => {
    setOpen(false);
    if (pending || (period.from === shownFrom && period.to === shownTo)) return;
    const params = new URLSearchParams(searchParams.toString());
    // Store date strings only (YYYY-MM-DD) — server handles timezone
    params.set("from", period.from);
    params.set("to", period.to);
    startTransition(() => router.push(`${pathname}?${params.toString()}`));
  };
  // التواريخ التي كُتبت ولم تُطبَّق لا تبقى بعد إغلاق النافذة، فلا تخالف الفترة المعروضة.
  const toggle = (next: boolean) => {
    if (next) { setFrom(shownFrom); setTo(shownTo); }
    setOpen(next);
  };

  return (
    <div role="group" aria-label="فترة التقرير" aria-busy={pending} className="flex w-full flex-col gap-2 sm:flex-row sm:flex-wrap lg:w-auto">
      <div className="grid grid-cols-4 gap-0.5 rounded-[10px] border bg-muted/50 p-[3px] sm:flex">
        {presets.map((p) => (
          <button
            key={p.key}
            type="button"
            aria-pressed={active === p.key}
            disabled={pending}
            onClick={() => apply(p)}
            className="h-8 whitespace-nowrap px-1 text-xs font-semibold text-muted-foreground transition-colors hover:text-foreground disabled:opacity-60 aria-pressed:bg-background aria-pressed:text-foreground aria-pressed:shadow-sm sm:px-3"
          >
            {p.label}
          </button>
        ))}
      </div>

      <Popover open={open} onOpenChange={toggle}>
        <PopoverTrigger asChild>
          <Button variant="outline" disabled={pending} className="h-10 justify-between gap-2 px-3 text-[13px] font-semibold shadow-none">
            <span className="flex items-center gap-2">
              {pending
                ? <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-hidden="true" />
                : <CalendarDays className="h-4 w-4 text-muted-foreground" aria-hidden="true" />}
              {pending ? "جارٍ تحديث التقرير…" : (
                <span className="tabular-nums">
                  <bdi>{shortDate(shownFrom)}</bdi>
                  {shownFrom !== shownTo && <> <span className="font-normal text-muted-foreground">إلى</span> <bdi>{shortDate(shownTo)}</bdi></>}
                </span>
              )}
            </span>
            {!pending && (
              <span className="flex items-center gap-2 text-xs font-normal text-muted-foreground">
                {periodLength({ from: shownFrom, to: shownTo })}
                <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
              </span>
            )}
          </Button>
        </PopoverTrigger>
        <PopoverContent align="end" dir="rtl" className="w-[min(20rem,calc(100vw-2rem))] rounded-xl">
          <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (valid) apply({ from, to }); }}>
            <p className="text-sm font-bold">فترة مخصصة</p>
            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1">
                <Label htmlFor="profit-period-from" className="text-xs text-muted-foreground">من</Label>
                <Input id="profit-period-from" type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} className="rounded-[10px] px-2 text-[13px]" />
              </div>
              <div className="space-y-1">
                <Label htmlFor="profit-period-to" className="text-xs text-muted-foreground">إلى</Label>
                <Input id="profit-period-to" type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} className="rounded-[10px] px-2 text-[13px]" />
              </div>
            </div>
            {!valid && <p role="status" className="text-xs text-destructive">تاريخ النهاية يجب ألا يسبق البداية.</p>}
            <Button type="submit" disabled={!valid} className="w-full rounded-[10px]">
              {valid ? `عرض ${periodLength({ from, to })}` : "عرض"}
            </Button>
          </form>
        </PopoverContent>
      </Popover>
    </div>
  );
}
