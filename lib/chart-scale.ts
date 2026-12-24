/** تدريجات مقروءة (1/2/5×10ⁿ) تغطي القيم وتشمل الصفر دائماً. */
export function niceTicks(values: number[], count = 4, integers = false): number[] {
  const max = Math.max(0, ...values);
  const min = Math.min(0, ...values);
  const raw = (max - min || 1) / count;
  const pow = 10 ** Math.floor(Math.log10(raw));
  let step = [1, 2, 5, 10].find((m) => m * pow >= raw * 0.999)! * pow;
  if (integers) step = Math.max(1, Math.ceil(step));
  const ticks: number[] = [];
  for (let i = Math.floor(min / step + 1e-9); i <= Math.ceil(max / step - 1e-9) || ticks.length < 2; i++) {
    ticks.push(Number((i * step).toPrecision(12)) + 0);
  }
  return ticks;
}

/** مواقع عناوين المحور الأفقي: موزّعة بالتساوي وتشمل أول يوم وآخر يوم. */
export function labelIndexes(count: number, wanted: number): number[] {
  const n = Math.min(count, Math.max(2, wanted));
  if (count <= 1) return count === 1 ? [0] : [];
  return Array.from({ length: n }, (_, i) => Math.round((i / (n - 1)) * (count - 1)));
}

export type Change = { direction: "up" | "down" | "same"; text: string };

/**
 * التغيّر عن قيمة سابقة. من 4 أضعاف فأكثر يُكتب «×8.5» لأن «754.6%» لا تُقرأ بسهولة.
 * قاعدة صفرية أو سالبة لا نسبة مئوية لها، فيبقى الاتجاه وحده.
 */
export function changeFrom(now: number, before: number): Change {
  const direction = Math.abs(now - before) < 1e-9 ? "same" : now > before ? "up" : "down";
  if (direction === "same") return { direction, text: "بلا تغيير" };
  if (before <= 0) return { direction, text: direction === "up" ? "ارتفع" : "انخفض" };
  const ratio = now / before;
  if (ratio >= 4) return { direction, text: `×${ratio.toFixed(ratio >= 10 ? 0 : 1)}` };
  return { direction, text: `${Math.abs((ratio - 1) * 100).toFixed(1)}%` };
}
