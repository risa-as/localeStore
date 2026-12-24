import { BarChart3, Info } from "lucide-react";
import ProfitDatePicker from "@/components/admin/profit-date-picker";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

export default function ProfitHeader({ from, to, today, orderCount }: { from: string; to: string; today: string; orderCount: number }) {
  return (
    <div className="flex flex-col gap-4 pb-6 lg:flex-row lg:items-center lg:justify-between">
      <div className="flex items-center gap-3">
        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[10px] bg-green-500/15 text-green-700 dark:text-green-400">
          <BarChart3 className="h-5 w-5" aria-hidden="true" />
        </div>
        <div>
          <h1 className="text-2xl font-bold leading-tight">تحليل الأرباح</h1>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[13px] text-muted-foreground">
            <span><b className="tabular-nums text-foreground">{orderCount.toLocaleString("en-US")}</b> طلب مكتمل</span>
            <span aria-hidden="true">·</span>
            <Popover>
              <PopoverTrigger className="inline-flex items-center gap-1 underline-offset-4 hover:text-foreground hover:underline">
                <Info className="h-3.5 w-3.5" aria-hidden="true" /> كيف تُحسب الأرباح؟
              </PopoverTrigger>
              <PopoverContent align="start" dir="rtl" className="w-[min(22rem,calc(100vw-2rem))] rounded-xl">
                <ul className="list-disc space-y-1.5 ps-4 text-[13px] leading-relaxed">
                  <li>أرباح الطلبات المكتملة بحسب تاريخ إنشاء الطلب، بعد التوصيل والتكاليف والمصاريف.</li>
                  <li>الراجع بلا كلفة مالية وفق سياسة المتجر.</li>
                  <li>هذا التقرير لا يمثل كشف تسويات نقدية يومياً.</li>
                </ul>
              </PopoverContent>
            </Popover>
          </div>
        </div>
      </div>
      <ProfitDatePicker key={`${from}:${to}`} from={from} to={to} today={today} />
    </div>
  );
}
