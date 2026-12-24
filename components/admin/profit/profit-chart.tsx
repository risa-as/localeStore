"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUp } from "lucide-react";
import { changeFrom, labelIndexes, niceTicks } from "@/lib/chart-scale";
import { previousPeriod, shortDate, type Period } from "@/lib/period-presets";
import { formatCurrency } from "@/lib/utils";

export type DailyPoint = { date: string; revenue: number; profit: number; orders: number };
type Metric = "profit" | "revenue" | "orders";
export type ComparisonItem = { label: string; now: number; before: number; kind: "money" | "percent" | "count" };

const METRICS: { key: Metric; tab: string; title: string; sub: string }[] = [
  // السلسلة اليومية لا تتضمن الإعلان والمصاريف (تُسجَّل للفترة كلها)، فلا تُسمّى «صافي الربح».
  { key: "profit", tab: "الربح", title: "تطوّر الربح", sub: "يتراكم يوماً بعد يوم، قبل طرح الإعلان والمصاريف" },
  { key: "revenue", tab: "الإيراد", title: "الإيراد اليومي", sub: "ما بقي من الطلبات بعد التوصيل، لكل يوم" },
  { key: "orders", tab: "الطلبات", title: "الطلبات اليومية", sub: "عدد الطلبات المكتملة لكل يوم" },
];

const H = 260;
const TOP = 12;
const BOTTOM = 28;
const GUTTER = 66;
const RIGHT = 14;

const whole = (v: number) => v.toLocaleString("en-US", { maximumFractionDigits: 2 });
/** القيم مخزّنة بالألف د.ع. */
const axisMoney = (v: number) => (v === 0 ? "0" : Math.abs(v) >= 1000 ? `${whole(v / 1000)} مليون` : `${whole(v)} ألف`);
const dayLabel = (date: string) => { const [, m, d] = date.split("-"); return `${Number(d)}/${Number(m)}`; };
const orderCount = (n: number) => `${whole(n)} طلب`;

export default function ProfitChart({ points, comparison, period }: { points: DailyPoint[]; comparison: ComparisonItem[]; period: Period }) {
  const [metric, setMetric] = useState<Metric>("profit");
  const [hover, setHover] = useState<number | null>(null);
  // الرسم بعرضه الفعلي بالبكسل: يملأ البطاقة، وتقع التواريخ والمؤشر على أيامها تماماً.
  const box = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(800);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => setW(Math.max(260, Math.round(entry.contentRect.width))));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const meta = METRICS.find((m) => m.key === metric)!;
  const isLine = metric === "profit";
  const sum = points.reduce((s, p) => s + p[metric], 0);
  const values = points.map((p) => p[metric]);
  if (isLine) for (let i = 1; i < values.length; i++) values[i] += values[i - 1];

  const ticks = niceTicks(values, 4, metric === "orders");
  const [low, high] = [ticks[0], ticks[ticks.length - 1]];
  const plotW = W - GUTTER - RIGHT;
  const slot = plotW / Math.max(1, points.length);
  const y = (v: number) => TOP + (1 - (v - low) / (high - low)) * (H - TOP - BOTTOM);
  const x = (i: number) => (isLine && points.length > 1 ? GUTTER + (i / (points.length - 1)) * plotW : GUTTER + (i + 0.5) * slot);
  const line = values.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  const barW = Math.min(36, Math.max(2, slot * 0.65));
  const labels = labelIndexes(points.length, W < 500 ? 4 : 8);
  // عند تغيير الفترة قد يبقى المؤشر على يوم لم يعد موجوداً.
  const at = hover !== null && hover < points.length ? hover : null;

  const pick = (clientX: number, el: SVGSVGElement) => {
    const rect = el.getBoundingClientRect();
    if (!rect.width || !points.length) return;
    const px = ((clientX - rect.left) / rect.width) * W - GUTTER;
    const i = isLine ? Math.round((px / plotW) * (points.length - 1)) : Math.floor(px / slot);
    setHover(Math.max(0, Math.min(points.length - 1, i)));
  };

  return (
    <div className="pa-panel">
      <div className="pa-ch-head">
        <div>
          <div className="pa-panel-title">{meta.title}</div>
          <div className="pa-sub">{meta.sub}</div>
        </div>
        <div className="pa-pd-tabs" role="group" aria-label="نوع الرسم">
          {METRICS.map((m) => (
            <button key={m.key} type="button" aria-pressed={metric === m.key} onClick={() => setMetric(m.key)}>{m.tab}</button>
          ))}
        </div>
      </div>

      {points.length === 0 ? (
        <div className="pa-sub py-10 text-center">لا توجد بيانات لعرضها في هذه الفترة</div>
      ) : (
        <>
          <p className="pa-ch-total">
            <b>{metric === "orders" ? orderCount(sum) : formatCurrency(sum)}</b> <span>مجموع الفترة</span>
          </p>
          <div ref={box} className="pa-chart-wrap" dir="ltr">
            {at !== null && (
              <div className="pa-tooltip" dir="rtl" style={{ left: Math.min(W - 90, Math.max(90, x(at))) }}>
                <div className="pa-tooltip-date">{shortDate(points[at].date)}</div>
                <dl className="pa-ch-tip">
                  <dt>ربح اليوم</dt><dd>{formatCurrency(points[at].profit)}</dd>
                  {isLine && <><dt>المتراكم</dt><dd>{formatCurrency(values[at])}</dd></>}
                  <dt>الإيراد</dt><dd>{formatCurrency(points[at].revenue)}</dd>
                  <dt>الطلبات</dt><dd>{whole(points[at].orders)}</dd>
                </dl>
              </div>
            )}
            <svg
              viewBox={`0 0 ${W} ${H}`}
              style={{ width: "100%", height: H, display: "block" }}
              role="img"
              aria-label={`${meta.title}: ${metric === "orders" ? orderCount(sum) : formatCurrency(sum)}`}
              onMouseMove={(e) => pick(e.clientX, e.currentTarget)}
              onMouseLeave={() => setHover(null)}
              onTouchStart={(e) => pick(e.touches[0].clientX, e.currentTarget)}
              onTouchMove={(e) => pick(e.touches[0].clientX, e.currentTarget)}
              onTouchEnd={() => setHover(null)}
            >
              <defs>
                <linearGradient id="paAreaGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="oklch(0.72 0.15 155)" stopOpacity="0.28" />
                  <stop offset="100%" stopColor="oklch(0.72 0.15 155)" stopOpacity="0" />
                </linearGradient>
              </defs>
              {ticks.map((t) => (
                <g key={t}>
                  <line x1={GUTTER} x2={W - RIGHT} y1={y(t)} y2={y(t)} stroke={t === 0 ? "var(--pa-border)" : "var(--pa-grid-line)"} />
                  {/* الوسط لا يتأثر باتجاه النص، بخلاف start/end */}
                  <text x={GUTTER / 2 - 4} y={y(t) + 4} direction="rtl" textAnchor="middle" className="pa-ch-axis">
                    {metric === "orders" ? whole(t) : axisMoney(t)}
                  </text>
                </g>
              ))}
              {labels.map((i, n) => (
                <text key={i} x={x(i)} y={H - 6} className="pa-ch-axis"
                  textAnchor={isLine && n === labels.length - 1 && n > 0 ? "end" : "middle"}
                  dx={isLine && n === labels.length - 1 && n > 0 ? RIGHT : 0}>
                  {dayLabel(points[i].date)}
                </text>
              ))}
              {isLine ? (
                <>
                  <path d={`${line} L${x(points.length - 1)},${y(0)} L${x(0)},${y(0)} Z`} fill="url(#paAreaGrad)" />
                  <path d={line} fill="none" stroke="var(--pa-green)" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
                </>
              ) : values.map((v, i) => (
                <rect key={i} x={x(i) - barW / 2} y={Math.min(y(v), y(0))} width={barW} height={v === 0 ? 0 : Math.max(1, Math.abs(y(v) - y(0)))}
                  rx={Math.min(4, barW / 4)} fill={v < 0 ? "var(--pa-danger)" : "var(--pa-green)"} opacity={at === null || at === i ? 1 : 0.4} />
              ))}
              {isLine && (
                <g pointerEvents="none">
                  {at !== null && <line x1={x(at)} x2={x(at)} y1={TOP} y2={H - BOTTOM} stroke="var(--pa-text-muted)" strokeDasharray="4 4" />}
                  <circle cx={x(at ?? points.length - 1)} cy={y(values[at ?? points.length - 1])} r="5" fill="var(--pa-green)" stroke="var(--pa-bg-panel)" strokeWidth="2.5" />
                </g>
              )}
            </svg>
          </div>
        </>
      )}

      {comparison.length > 0 && <Comparison items={comparison} period={previousPeriod(period)} />}
    </div>
  );
}

function Comparison({ items, period }: { items: ComparisonItem[]; period: Period }) {
  const show = (v: number, kind: ComparisonItem["kind"]) =>
    kind === "money" ? formatCurrency(v) : kind === "percent" ? `${v.toFixed(1)}%` : orderCount(v);
  return (
    <div className="pa-ch-cmp">
      <p>
        مقارنة بالفترة السابقة <span><bdi>{shortDate(period.from)}</bdi>{period.from !== period.to && <> إلى <bdi>{shortDate(period.to)}</bdi></>}</span>
      </p>
      <dl>
        {items.map(({ label, now, before, kind }) => {
          const change = changeFrom(now, before);
          // الهامش نسبة أصلاً، ففرقه بالنقاط لا بنسبة من نسبة.
          const text = kind === "percent" && change.direction !== "same" ? `${Math.abs(now - before).toFixed(1)} نقطة` : change.text;
          return (
            <div key={label}>
              <dt>{label}</dt>
              <dd data-direction={change.direction}>
                {change.direction === "up" && <ArrowUp className="h-3.5 w-3.5" aria-label="ارتفاع" />}
                {change.direction === "down" && <ArrowDown className="h-3.5 w-3.5" aria-label="انخفاض" />}
                {text}
              </dd>
              <dd className="pa-ch-was">كان {show(before, kind)}</dd>
            </div>
          );
        })}
      </dl>
    </div>
  );
}
