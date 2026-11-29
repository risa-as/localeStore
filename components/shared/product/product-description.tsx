import { CheckCircle2 } from "lucide-react";
import { formatDescription, type DescriptionBlock } from "@/lib/description-format";

type Group =
  | { kind: "points"; items: Extract<DescriptionBlock, { type: "point" }>[] }
  | { kind: "facts"; items: Extract<DescriptionBlock, { type: "fact" }>[] }
  | { kind: "single"; block: Exclude<DescriptionBlock, { type: "point" | "fact" }> };

/** يجمع النقاط المتتالية في قائمة واحدة، والمعلومات المتتالية في بطاقة واحدة. */
function group(blocks: DescriptionBlock[]): Group[] {
  const out: Group[] = [];
  for (const b of blocks) {
    const last = out[out.length - 1];
    if (b.type === "point") {
      if (last?.kind === "points") last.items.push(b);
      else out.push({ kind: "points", items: [b] });
    } else if (b.type === "fact") {
      if (last?.kind === "facts") last.items.push(b);
      else out.push({ kind: "facts", items: [b] });
    } else out.push({ kind: "single", block: b });
  }
  return out;
}

/**
 * وصف المنتج في صفحة الهبوط بأقسام ونقاط واضحة بدل كتلة نص واحدة — يُشتق من
 * أسطر الوصف كما يكتبها المشرف (انظر lib/description-format.ts).
 */
export function ProductDescription({ text }: { text: string }) {
  const groups = group(formatDescription(text));
  if (!groups.length) return null;

  return (
    <div className="space-y-4 text-slate-600">
      {groups.map((g, i) => {
        if (g.kind === "points")
          return (
            <ul key={i} className="space-y-3">
              {g.items.map((p, j) => (
                <li key={j} className="flex items-start gap-3">
                  <CheckCircle2 className="w-5 h-5 mt-0.5 shrink-0 text-emerald-500" />
                  <p className="leading-relaxed">
                    <span className="font-bold text-slate-900">{p.title}: </span>
                    {p.text}
                  </p>
                </li>
              ))}
            </ul>
          );
        if (g.kind === "facts")
          return (
            <div key={i} className="rounded-2xl bg-white/70 border border-slate-100 shadow-sm divide-y divide-slate-100">
              {g.items.map((f, j) => (
                <p key={j} className="flex items-start gap-3 px-4 py-3 leading-relaxed text-slate-700">
                  <span className="text-lg leading-6 shrink-0 w-6 text-center text-slate-400" aria-hidden>
                    {f.emoji ?? "•"}
                  </span>
                  <span className="font-medium">{f.text}</span>
                </p>
              ))}
            </div>
          );
        const b = g.block;
        if (b.type === "heading")
          return (
            <h3 key={i} className="flex items-center gap-2.5 pt-3 text-lg font-bold text-slate-900">
              {b.emoji && (
                <span className="w-9 h-9 shrink-0 rounded-xl bg-amber-50 border border-amber-100 flex items-center justify-center text-lg" aria-hidden>
                  {b.emoji}
                </span>
              )}
              {b.text}
            </h3>
          );
        return (
          <p
            key={i}
            className={b.lead ? "text-xl font-semibold leading-relaxed text-slate-900" : "text-lg font-light leading-relaxed"}
          >
            {b.text}
          </p>
        );
      })}
    </div>
  );
}
