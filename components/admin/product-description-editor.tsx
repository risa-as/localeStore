"use client";

import { useState } from "react";
import { BookOpen, Eye, FileText, Wand2 } from "lucide-react";
import { Textarea } from "../ui/textarea";
import { Button } from "../ui/button";
import { ProductDescription } from "@/components/shared/product/product-description";

/** هيكل جاهز يُدرج في الحقل — يتبع قواعد التنسيق نفسها. */
const TEMPLATE = `جملة افتتاحية قوية تلخّص أهم فائدة للمنتج!

لمن هذا المنتج؟ فقرة قصيرة تصف المشكلة التي يحلّها ولماذا هو الحل.

📦 مميزات المنتج:
الميزة الأولى: شرح مختصر لها.
الميزة الثانية: شرح مختصر لها.
الميزة الثالثة: شرح مختصر لها.

✨ ماذا يضم السيت؟
يأتي المنتج مع: (القطعة الأساسية) + (الملحقات).

💰 السعر: 20,000 دينار فقط!
🚚 التوصيل: 5,000 دينار لجميع المحافظات.

🔥 جملة ختامية تحث على الطلب الآن!`;

const RULES: { example: string; result: string }[] = [
  { example: "السطر الأول", result: "يظهر كجملة افتتاحية بخط عريض كبير." },
  { example: "📦 مميزات المنتج:", result: "سطر قصير ينتهي بـ «:» أو «؟» يصبح عنوان قسم." },
  { example: "قطع دقيق: شرح الميزة", result: "تحت العنوان: «عنوان: شرح» يصبح نقطة ✓ والعنوان عريض." },
  { example: "💰 السعر: 20,000 دينار", result: "سطر يبدأ بإيموجي يصبح معلومة داخل بطاقة." },
  { example: "(سطر فارغ)", result: "افصل بين الفقرات والأقسام بسطر فارغ — وضع كل ميزة في سطر مستقل." },
];

/**
 * حقل وصف المنتج مع دليل الكتابة، وقالب جاهز، ومعاينة حية بنفس مكوّن صفحة
 * الهبوط — يرى المشرف شكل الوصف قبل الحفظ.
 */
export default function ProductDescriptionEditor({
  value,
  onChange,
  onBlur,
  placeholder,
  disabled,
}: {
  value: string;
  onChange: (value: string) => void;
  onBlur?: () => void;
  placeholder?: string;
  disabled?: boolean;
}) {
  const [showGuide, setShowGuide] = useState(!value);

  const insertTemplate = () => {
    if (value.trim() && !window.confirm("سيُستبدل الوصف الحالي بالقالب. هل تريد المتابعة؟")) return;
    onChange(TEMPLATE);
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="outline" size="sm" onClick={() => setShowGuide((v) => !v)} aria-expanded={showGuide}>
          <BookOpen className="w-4 h-4" /> {showGuide ? "إخفاء دليل الكتابة" : "دليل الكتابة"}
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={insertTemplate} disabled={disabled}>
          <Wand2 className="w-4 h-4" /> إدراج قالب
        </Button>
      </div>

      {showGuide && (
        <div className="rounded-lg border bg-muted/40 p-3 text-sm">
          <p className="font-medium mb-2">كيف يتحوّل ما تكتبه إلى تنسيق في صفحة الهبوط:</p>
          <ul className="space-y-1.5">
            {RULES.map((r) => (
              <li key={r.example} className="flex flex-wrap items-baseline gap-x-2">
                <code className="rounded bg-background border px-1.5 py-0.5 text-xs whitespace-nowrap">{r.example}</code>
                <span className="text-muted-foreground text-xs">{r.result}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="space-y-1.5">
          <p className="text-xs font-medium text-muted-foreground flex items-center gap-1.5">
            <FileText className="w-3.5 h-3.5" /> النص
          </p>
          <Textarea
            dir="rtl"
            rows={18}
            className="resize-y min-h-[22rem] leading-relaxed"
            placeholder={placeholder}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            onBlur={onBlur}
            disabled={disabled}
          />
        </div>
        <div className="space-y-1.5">
          <p className="text-xs font-medium text-muted-foreground flex items-center gap-1.5">
            <Eye className="w-3.5 h-3.5" /> المعاينة كما تظهر للزبون
          </p>
          <div
            dir="rtl"
            className="rounded-lg border bg-gradient-to-b from-slate-50 to-white p-5 min-h-[22rem] max-h-[40rem] overflow-y-auto"
          >
            {value.trim() ? (
              <ProductDescription text={value} />
            ) : (
              <p className="text-sm text-slate-400 text-center pt-24">اكتب الوصف أو أدرج القالب لترى المعاينة هنا.</p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
