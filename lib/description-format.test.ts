import { formatDescription } from "./description-format";

const kabsh = "وداعاً لأسلاك الربط التقليدية المتعبة.. الحل الأقوى والأسرع صار متوفر!\n\nلكل محترف، فني، أو صاحب مشروع يبحث عن المتانة، وفرنالك أداة شد وقطع القفايص المعدنية.\n\n📦 مميزات الأداة الاحترافية:\n\nشد وقطع بضغطة واحدة: تصميم ميكانيكي ذكي يقوم بسحب القفيص المعدني.\n\nقفايص فولاذية لا تصدأ: تعمل الأداة مع قفايص من الستانلس ستيل (Stainless Steel 304)، المقاومة للصدأ.\n\n✨ ماذا يضم السيت؟\nيأتي المنتج عبارة عن (أداة الشد والقطع الاحترافية) + (كيس شناطات فولاذية يحتوي على 50 قطعة بمقاس (0.46 × 30 سم).\n\n💰 السعر: 27,000 دينار فقط!\n🚚 أجور التوصيل: 5000 دينار لجميع المحافظات.\n\n🔥 لا تساوم على قوة التثبيت واختصر وقتك.";

it("turns the kabsh description into a lead, sections, points and facts", () => {
  const b = formatDescription(kabsh);
  expect(b.map((x) => x.type)).toEqual(["para", "para", "heading", "point", "point", "heading", "para", "fact", "fact", "fact"]);
  expect(b[0]).toMatchObject({ lead: true });
  expect(b[1]).toMatchObject({ lead: false });
  expect(b[2]).toEqual({ type: "heading", emoji: "📦", text: "مميزات الأداة الاحترافية" });
  expect(b[3]).toMatchObject({ title: "شد وقطع بضغطة واحدة" });
  expect(b[5]).toEqual({ type: "heading", emoji: "✨", text: "ماذا يضم السيت؟" });
  expect(b[7]).toEqual({ type: "fact", emoji: "💰", text: "السعر: 27,000 دينار فقط!" });
});

it("keeps a plain one-line description as a single paragraph", () => {
  expect(formatDescription("منتج ممتاز بجودة عالية")).toEqual([{ type: "para", text: "منتج ممتاز بجودة عالية", lead: true }]);
  expect(formatDescription("")).toEqual([]);
});

it("does not treat 'label: text' as a point outside a section", () => {
  expect(formatDescription("المادة: ستانلس ستيل")[0].type).toBe("para");
});
