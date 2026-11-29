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

const cutter = "قطاعة الأنابيب الاحترافية المدمجة..\nقطع نظيف ودقيق بدون عناء!\n\nلكل فني صيانة، سباك، أو ميكانيكي يبحث عن السرعة والدقة في العمل.\n\n📦 مميزات القطاعة الاحترافية:قطع دقيق ونظيف: مزودة بشفرة دائرية حادة.\n\nاستخدامات متعددة: مخصصة لقطع مجموعة واسعة من المواسير.\n\nمثالية للأماكن الضيقة: تصميم مدمج.\n\n💰 السعر:سعر القطعة الواحدة: 20,000 دينار فقط!\nالتوصيل: مجاني لجميع محافظات العراق!\n\n🔥 اختصر وقتك وانجز عملك بدقة عالية.. اطلبها الآن!";

it("repairs a heading glued to its first point and keeps plain facts in the facts card", () => {
  const b = formatDescription(cutter);
  expect(b.map((x) => x.type)).toEqual(["para", "para", "para", "heading", "point", "point", "point", "fact", "fact", "fact"]);
  expect(b[3]).toEqual({ type: "heading", emoji: "📦", text: "مميزات القطاعة الاحترافية" });
  expect(b[4]).toMatchObject({ title: "قطع دقيق ونظيف" });
  expect(b[7]).toEqual({ type: "fact", emoji: "💰", text: "السعر:سعر القطعة الواحدة: 20,000 دينار فقط!" });
  expect(b[8]).toEqual({ type: "fact", emoji: null, text: "التوصيل: مجاني لجميع محافظات العراق!" });
});

it("keeps a point with a second colon inside a section as one point", () => {
  const b = formatDescription("📦 المميزات:\nمقبض مريح: مصمم لراحة اليد: مع عجلة تدوير");
  expect(b.map((x) => x.type)).toEqual(["heading", "point"]);
  expect(b[1]).toMatchObject({ title: "مقبض مريح", text: "مصمم لراحة اليد: مع عجلة تدوير" });
});
