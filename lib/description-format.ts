/**
 * يحوّل وصف المنتج (نص حر يكتبه المشرف بأسطر) إلى كتل عرض مرتّبة — بلا أي
 * تغيير في طريقة الكتابة:
 *
 *  - سطر قصير ينتهي بـ «:» أو «؟» (مثل «📦 مميزات الأداة:») → عنوان قسم.
 *  - سطر «عنوان قصير: شرح» داخل قسم → نقطة بعنوان عريض.
 *  - سطر يبدأ بإيموجي (مثل «💰 السعر: ...») → سطر معلومة بأيقونته.
 *  - غير ذلك → فقرة. أول فقرة تُعرض كمقدمة.
 *
 * تسامح مع أخطاء الكتابة الشائعة:
 *  - عنوان ملتصق بأول نقطة في نفس السطر («📦 المميزات:قطع دقيق: …») → عنوان + نقطة.
 *  - «عنوان: شرح» بلا إيموجي مباشرة بعد معلومة → يُضم لبطاقة المعلومات.
 *
 * وحدة خالصة بلا استيرادات — انظر description-format.test.ts.
 */

export type DescriptionBlock =
  | { type: "heading"; emoji: string | null; text: string }
  | { type: "point"; title: string; text: string }
  | { type: "fact"; emoji: string | null; text: string }
  | { type: "para"; text: string; lead: boolean };

// إيموجي في بداية السطر (مع محدِّد الشكل ومُلصِق العرض الصفري).
const LEADING_EMOJI = /^((?:\p{Extended_Pictographic}|\p{Regional_Indicator})(?:️|‍(?:\p{Extended_Pictographic}))*)\s*/u;

function splitEmoji(line: string): { emoji: string | null; rest: string } {
  const m = line.match(LEADING_EMOJI);
  return m ? { emoji: m[1], rest: line.slice(m[0].length).trim() } : { emoji: null, rest: line };
}

const POINT = /^([^:：]{2,40})[:：]\s*(\S.*)$/;
const wordCount = (t: string) => t.trim().split(/\s+/).length;

const isHeading = (text: string) => text.length <= 60 && /[:：؟?]$/.test(text) && !/[:：]\s*\S/.test(text.slice(0, -1));

export function formatDescription(raw: string | null | undefined): DescriptionBlock[] {
  const lines = (raw ?? "").replace(/\r\n?/g, "\n").split("\n").map((l) => l.trim()).filter(Boolean);
  const blocks: DescriptionBlock[] = [];
  let inSection = false;
  let sawPara = false;

  for (const line of lines) {
    const { emoji, rest } = splitEmoji(line);
    // عنوان ملتصق بأول نقطة: «مميزات القطاعة:قطع دقيق: شرح» — العنوان كلمتان فأكثر،
    // وما بعده نفسه «عنوان: شرح» (فلا يُخلط بمعلومة مثل «السعر: 20 ألف»).
    const glued = rest.match(/^([^:：]{4,40})[:：]\s*(.+)$/);
    // (لا يُطبَّق على نقطة عادية داخل قسم فيها نقطتان «:» — إلا إن بدأت بإيموجي.)
    if (glued && (emoji || !inSection) && wordCount(glued[1]) >= 2 && POINT.test(glued[2]) && !/^\d/.test(glued[2])) {
      const point = glued[2].match(POINT)!;
      blocks.push({ type: "heading", emoji, text: glued[1].trim() });
      blocks.push({ type: "point", title: point[1].trim(), text: point[2].trim() });
      inSection = true;
      continue;
    }
    if (rest && isHeading(rest)) {
      blocks.push({ type: "heading", emoji, text: rest.replace(/[:：]$/, "") });
      inSection = true;
      continue;
    }
    if (emoji && rest) {
      blocks.push({ type: "fact", emoji, text: rest });
      continue;
    }
    // «عنوان: شرح» بلا إيموجي بعد معلومة مباشرة → معلومة في نفس البطاقة.
    if (blocks[blocks.length - 1]?.type === "fact" && POINT.test(rest)) {
      blocks.push({ type: "fact", emoji: null, text: rest });
      continue;
    }
    const point = inSection ? rest.match(POINT) : null;
    if (point) {
      blocks.push({ type: "point", title: point[1].trim(), text: point[2].trim() });
      continue;
    }
    blocks.push({ type: "para", text: rest || line, lead: !sawPara && !inSection && blocks.length === 0 });
    sawPara = true;
  }
  return blocks;
}
