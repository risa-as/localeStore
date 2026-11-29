"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Copy, Eye, EyeOff, ExternalLink, History, KeyRound, Loader2, Lock, LockOpen, Pencil, Plus,
  RefreshCw, Search, ShieldCheck, Trash2, TriangleAlert, Wand2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import {
  changeVaultPassword, createVaultConfig, deleteVaultEntry, recordVaultUnlock, saveVaultEntry, type VaultState,
} from "@/lib/actions/vault.actions";
import {
  createVault, decryptItem, encryptItem, generatePassword, masterPasswordIssue, rewrapWithPassword,
  unlockWithPassword, unlockWithRecovery, type VaultItem, type VaultKeys,
} from "@/lib/vault-crypto";

const AUTO_LOCK_MS = 5 * 60_000;
const CLIPBOARD_CLEAR_MS = 30_000;
type Row = { id: string; updatedAt: string; item: VaultItem | null };
type Ready = Extract<VaultState, { status: "ready" }>;

const EVENT_LABEL: Record<string, string> = {
  create: "إنشاء الخزنة", unlock: "فتح بكلمة السر", unlock_recovery: "فتح بمفتاح الاسترداد",
  add: "إضافة عنصر", update: "تعديل عنصر", delete: "حذف عنصر", change_password: "تغيير كلمة السر الرئيسية",
};

export default function VaultClient({ initial }: { initial: VaultState }) {
  // لو وصل المشرف من المتجر بتنقّل داخلي يبقى سكربت بكسل فيسبوك محمّلاً في الصفحة
  // (لا يُحمَّل في /admin). إعادة تحميل كاملة واحدة تُخرجه قبل فتح الخزنة.
  useEffect(() => {
    if (!(window as { fbq?: unknown }).fbq) {
      try {
        sessionStorage.removeItem("vault-reloaded"); // صفحة نظيفة — يسمح بإعادة واحدة في الزيارة القادمة
      } catch {}
      return;
    }
    try {
      if (sessionStorage.getItem("vault-reloaded")) return;
      sessionStorage.setItem("vault-reloaded", "1");
    } catch {
      return;
    }
    window.location.reload();
  }, []);

  const [state, setState] = useState(initial);
  const [dek, setDek] = useState<CryptoKey | null>(null);
  const [rows, setRows] = useState<Row[]>([]);

  const lock = useCallback(() => {
    setDek(null);
    setRows([]);
  }, []);

  const openWith = useCallback(async (key: CryptoKey, entries: Ready["entries"]) => {
    const decrypted = await Promise.all(
      entries.map(async (e) => ({
        id: e.id,
        updatedAt: e.updatedAt,
        item: await decryptItem(key, e.ciphertext, e.iv).catch(() => null),
      })),
    );
    setRows(decrypted);
    setDek(key);
  }, []);

  // قفل تلقائي بعد 5 دقائق بلا نشاط — المفتاح في ذاكرة الصفحة فقط.
  const lastActive = useRef(0);
  useEffect(() => {
    if (!dek) return;
    lastActive.current = Date.now();
    const bump = () => (lastActive.current = Date.now());
    const events = ["mousemove", "keydown", "click", "touchstart", "scroll"] as const;
    events.forEach((e) => window.addEventListener(e, bump, { passive: true }));
    const timer = window.setInterval(() => {
      if (Date.now() - lastActive.current > AUTO_LOCK_MS) lock();
    }, 10_000);
    return () => {
      events.forEach((e) => window.removeEventListener(e, bump));
      window.clearInterval(timer);
    };
  }, [dek, lock]);

  if (state.status === "disabled")
    return (
      <Panel icon={<TriangleAlert className="w-6 h-6 text-amber-600" />} title="الخزنة غير مفعّلة على هذا المتجر">
        <p className="text-sm text-muted-foreground">
          جداول الخزنة غير موجودة في قاعدة بيانات هذا المتجر. لتفعيلها هنا شغّل من مجلد المشروع:
        </p>
        <code className="block rounded-md bg-muted p-3 text-xs" dir="ltr">
          {'$env:DATABASE_URL="..."; npx prisma db execute --file scripts/sql/vault.sql'}
        </code>
      </Panel>
    );

  if (state.status === "setup")
    return (
      <SetupVault
        onCreated={(keys, key) => {
          setState({ status: "ready", keys, entries: [], events: [] });
          setDek(key);
          setRows([]);
        }}
      />
    );

  if (!dek)
    return (
      <UnlockVault
        keys={state.keys}
        onUnlocked={(key, newKeys) => {
          if (newKeys) setState({ ...state, keys: newKeys });
          return openWith(key, state.entries);
        }}
      />
    );

  return (
    <VaultView
      dek={dek}
      keys={state.keys}
      rows={rows}
      setRows={setRows}
      events={state.events}
      onKeysChanged={(keys) => setState({ ...state, keys })}
      onEntriesChanged={(entries) => setState({ ...state, entries })}
      entries={state.entries}
      onLock={lock}
    />
  );
}

/* ───────────────────────── إنشاء ───────────────────────── */

function SetupVault({ onCreated }: { onCreated: (keys: VaultKeys, dek: CryptoKey) => void }) {
  const { toast } = useToast();
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<{ keys: VaultKeys; dek: CryptoKey; recoveryKey: string } | null>(null);
  const [saved, setSaved] = useState(false);
  const issue = pw ? masterPasswordIssue(pw) : null;

  const start = async () => {
    setBusy(true);
    try {
      setPending(await createVault(pw));
    } catch (e) {
      toast({ variant: "destructive", description: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const finish = async () => {
    if (!pending) return;
    setBusy(true);
    const r = await createVaultConfig(pending.keys).catch((e: Error) => ({ success: false, message: e.message }));
    setBusy(false);
    if (!r.success) return toast({ variant: "destructive", description: r.message });
    onCreated(pending.keys, pending.dek);
  };

  if (pending)
    return (
      <Panel icon={<KeyRound className="w-6 h-6 text-primary" />} title="احفظ مفتاح الاسترداد الآن">
        <p className="text-sm text-muted-foreground">
          هذا المفتاح هو الطريقة الوحيدة لفتح الخزنة إن نسيت كلمة السر الرئيسية. <b>لن يظهر مرة أخرى</b> ولا يمكن
          استرجاعه — اكتبه على ورقة أو احفظه في مكان آمن خارج هذا النظام.
        </p>
        <div className="rounded-lg border-2 border-dashed border-primary/40 bg-primary/5 p-4 text-center">
          <p dir="ltr" className="font-mono text-base sm:text-lg font-bold tracking-wider break-all select-all">
            {pending.recoveryKey}
          </p>
        </div>
        <Button type="button" variant="outline" size="sm" onClick={() => copyText(pending.recoveryKey, toast, false)}>
          <Copy className="w-4 h-4" /> نسخ المفتاح
        </Button>
        <label className="flex items-center gap-2 text-sm cursor-pointer">
          <Checkbox checked={saved} onCheckedChange={(c) => setSaved(!!c)} />
          كتبت مفتاح الاسترداد وحفظته في مكان آمن
        </label>
        <Button type="button" className="w-full" disabled={!saved || busy} onClick={finish}>
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <ShieldCheck className="w-4 h-4" />} إنشاء الخزنة
        </Button>
      </Panel>
    );

  return (
    <Panel icon={<ShieldCheck className="w-6 h-6 text-primary" />} title="إنشاء الخزنة">
      <ul className="text-sm text-muted-foreground space-y-1 list-disc ps-5">
        <li>كل ما تحفظه يُشفَّر في متصفحك بكلمة سر رئيسية قبل إرساله — حتى من يصل لقاعدة البيانات لا يستطيع قراءته.</li>
        <li>اختر كلمة سر <b>مختلفة</b> عن كلمة دخول النظام: جملة من عدة كلمات تتذكرها.</li>
        <li>نسيانها مع ضياع مفتاح الاسترداد يعني ضياع محتوى الخزنة نهائياً.</li>
      </ul>
      <PasswordInput value={pw} onChange={setPw} placeholder="كلمة السر الرئيسية" autoFocus />
      {issue && <p className="text-xs text-amber-700">{issue}</p>}
      <PasswordInput value={pw2} onChange={setPw2} placeholder="أعد كتابتها" />
      {pw2 && pw2 !== pw && <p className="text-xs text-red-600">غير متطابقتين</p>}
      <Button type="button" className="w-full" disabled={busy || !!issue || !pw || pw !== pw2} onClick={start}>
        {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <KeyRound className="w-4 h-4" />} متابعة
      </Button>
    </Panel>
  );
}

/* ───────────────────────── فتح ───────────────────────── */

function UnlockVault({
  keys,
  onUnlocked,
}: {
  keys: VaultKeys;
  onUnlocked: (dek: CryptoKey, newKeys?: VaultKeys) => Promise<void>;
}) {
  const { toast } = useToast();
  const [mode, setMode] = useState<"password" | "recovery" | "reset">("password");
  const [pw, setPw] = useState("");
  const [rec, setRec] = useState("");
  const [newPw, setNewPw] = useState("");
  const [newPw2, setNewPw2] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const recovered = useRef<CryptoKey | null>(null);
  const issue = newPw ? masterPasswordIssue(newPw) : null;

  const run = async (f: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await f();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const byPassword = () =>
    run(async () => {
      const dek = await unlockWithPassword(keys, pw);
      setPw("");
      recordVaultUnlock("password").catch(() => {});
      await onUnlocked(dek);
    });

  const byRecovery = () =>
    run(async () => {
      recovered.current = await unlockWithRecovery(keys, rec);
      setRec("");
      setMode("reset");
    });

  const resetPassword = () =>
    run(async () => {
      const dek = recovered.current!;
      const next = await rewrapWithPassword(dek, newPw);
      await changeVaultPassword(next);
      recordVaultUnlock("recovery").catch(() => {});
      toast({ description: "عُيّنت كلمة سر رئيسية جديدة" });
      await onUnlocked(dek, { ...keys, ...next });
    });

  return (
    <Panel icon={<Lock className="w-6 h-6 text-primary" />} title="الخزنة مقفلة">
      {mode === "password" && (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (pw) byPassword();
          }}
        >
          <PasswordInput value={pw} onChange={setPw} placeholder="كلمة السر الرئيسية" autoFocus />
          <Button type="submit" className="w-full" disabled={busy || !pw}>
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <LockOpen className="w-4 h-4" />} فتح الخزنة
          </Button>
          <button type="button" className="text-xs text-muted-foreground underline" onClick={() => setMode("recovery")}>
            نسيت كلمة السر؟ استخدم مفتاح الاسترداد
          </button>
        </form>
      )}
      {mode === "recovery" && (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (rec) byRecovery();
          }}
        >
          <Input dir="ltr" className="font-mono" value={rec} onChange={(e) => setRec(e.target.value)} placeholder="XXXX-XXXX-XXXX-…" autoFocus />
          <Button type="submit" className="w-full" disabled={busy || !rec}>
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <KeyRound className="w-4 h-4" />} تحقق من المفتاح
          </Button>
          <button type="button" className="text-xs text-muted-foreground underline" onClick={() => setMode("password")}>
            رجوع لكلمة السر
          </button>
        </form>
      )}
      {mode === "reset" && (
        <div className="space-y-3">
          <p className="text-sm text-green-700">مفتاح الاسترداد صحيح. اختر كلمة سر رئيسية جديدة:</p>
          <PasswordInput value={newPw} onChange={setNewPw} placeholder="كلمة السر الجديدة" autoFocus />
          {issue && <p className="text-xs text-amber-700">{issue}</p>}
          <PasswordInput value={newPw2} onChange={setNewPw2} placeholder="أعد كتابتها" />
          <Button type="button" className="w-full" disabled={busy || !!issue || !newPw || newPw !== newPw2} onClick={resetPassword}>
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <ShieldCheck className="w-4 h-4" />} حفظ وفتح الخزنة
          </Button>
        </div>
      )}
      {busy && mode !== "reset" && <p className="text-xs text-muted-foreground">جارٍ التحقق… (يستغرق ثانية عمداً لصعوبة التخمين)</p>}
      {error && <p className="text-sm text-red-600">{error}</p>}
    </Panel>
  );
}

/* ───────────────────────── المحتوى ───────────────────────── */

function VaultView({
  dek, keys, rows, setRows, entries, events, onKeysChanged, onEntriesChanged, onLock,
}: {
  dek: CryptoKey;
  keys: VaultKeys;
  rows: Row[];
  setRows: React.Dispatch<React.SetStateAction<Row[]>>;
  entries: Ready["entries"];
  events: Ready["events"];
  onKeysChanged: (keys: VaultKeys) => void;
  onEntriesChanged: (entries: Ready["entries"]) => void;
  onLock: () => void;
}) {
  const { toast } = useToast();
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ id?: string; item: VaultItem } | null>(null);
  const [changingPw, setChangingPw] = useState(false);
  const [showLog, setShowLog] = useState(false);

  const categories = useMemo(
    () => [...new Set(rows.map((r) => r.item?.category.trim()).filter((c): c is string => !!c))].sort(),
    [rows],
  );
  const visible = rows
    .filter((r) => !category || r.item?.category.trim() === category)
    .filter((r) => {
      if (!query.trim()) return true;
      const q = query.trim().toLowerCase();
      const i = r.item;
      return !!i && [i.title, i.username, i.url, i.notes, i.category].some((f) => f.toLowerCase().includes(q));
    })
    .sort((a, b) => (a.item?.title ?? "").localeCompare(b.item?.title ?? "", "ar"));

  const save = async (id: string | undefined, item: VaultItem) => {
    const box = await encryptItem(dek, item);
    const r = await saveVaultEntry({ id, ...box });
    setRows((list) =>
      id ? list.map((x) => (x.id === id ? { id, updatedAt: r.updatedAt, item } : x)) : [...list, { id: r.id, updatedAt: r.updatedAt, item }],
    );
    onEntriesChanged(
      id
        ? entries.map((e) => (e.id === id ? { ...e, ...box, updatedAt: r.updatedAt } : e))
        : [...entries, { id: r.id, ...box, updatedAt: r.updatedAt }],
    );
    toast({ description: id ? "حُفظ التعديل" : "أُضيف إلى الخزنة" });
  };

  const remove = async (row: Row) => {
    if (!window.confirm(`حذف «${row.item?.title ?? "هذا العنصر"}» نهائياً من الخزنة؟`)) return;
    await deleteVaultEntry(row.id);
    setRows((list) => list.filter((x) => x.id !== row.id));
    onEntriesChanged(entries.filter((e) => e.id !== row.id));
    toast({ description: "حُذف العنصر" });
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="absolute end-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="ابحث بالاسم أو الإيميل أو الملاحظة" className="pe-9" />
        </div>
        <Button type="button" onClick={() => setEditing({ item: { title: "", category: category ?? "", username: "", password: "", url: "", notes: "" } })}>
          <Plus className="w-4 h-4" /> إضافة حساب
        </Button>
        <Button type="button" variant="outline" onClick={() => setChangingPw(true)}>
          <KeyRound className="w-4 h-4" /> تغيير كلمة السر
        </Button>
        <Button type="button" variant="outline" onClick={onLock}>
          <Lock className="w-4 h-4" /> قفل
        </Button>
      </div>

      {categories.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          <Chip on={!category} onClick={() => setCategory(null)}>الكل ({rows.length})</Chip>
          {categories.map((c) => (
            <Chip key={c} on={category === c} onClick={() => setCategory(c)}>
              {c} ({rows.filter((r) => r.item?.category.trim() === c).length})
            </Chip>
          ))}
        </div>
      )}

      {rows.length === 0 ? (
        <div className="rounded-xl border border-dashed p-10 text-center text-sm text-muted-foreground">
          الخزنة فارغة — أضف أول حساب.
        </div>
      ) : visible.length === 0 ? (
        <p className="text-sm text-muted-foreground">لا نتائج.</p>
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {visible.map((row) => (
            <EntryCard key={row.id} row={row} onEdit={() => row.item && setEditing({ id: row.id, item: row.item })} onDelete={() => remove(row)} />
          ))}
        </div>
      )}

      <div className="rounded-lg border">
        <button type="button" className="w-full flex items-center justify-between p-3 text-sm" onClick={() => setShowLog((v) => !v)}>
          <span className="flex items-center gap-2 text-muted-foreground"><History className="w-4 h-4" /> سجل الخزنة (آخر 15)</span>
          <span className="text-xs text-muted-foreground">{showLog ? "إخفاء" : "عرض"}</span>
        </button>
        {showLog && (
          <ul className="border-t divide-y text-xs">
            {events.length === 0 && <li className="p-3 text-muted-foreground">لا أحداث بعد.</li>}
            {events.map((e, i) => (
              <li key={i} className="p-2.5 flex justify-between gap-2">
                <span>{EVENT_LABEL[e.action] ?? e.action}{e.by ? ` — ${e.by}` : ""}</span>
                <span className="text-muted-foreground" dir="ltr">{new Date(e.at).toLocaleString("en-GB")}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
      <p className="text-[11px] text-muted-foreground">تُقفل الخزنة تلقائياً بعد 5 دقائق بلا نشاط، وعند إغلاق الصفحة.</p>

      {editing && (
        <EntryDialog
          initial={editing}
          categories={categories}
          onClose={() => setEditing(null)}
          onSave={async (item) => {
            await save(editing.id, item);
            setEditing(null);
          }}
        />
      )}
      {changingPw && (
        <ChangePasswordDialog
          keys={keys}
          dek={dek}
          onClose={() => setChangingPw(false)}
          onChanged={(next) => {
            onKeysChanged({ ...keys, ...next });
            setChangingPw(false);
            toast({ description: "تغيّرت كلمة السر الرئيسية" });
          }}
        />
      )}
    </div>
  );
}

function EntryCard({ row, onEdit, onDelete }: { row: Row; onEdit: () => void; onDelete: () => void }) {
  const { toast } = useToast();
  const [show, setShow] = useState(false);
  const i = row.item;
  if (!i)
    return (
      <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700 flex items-center justify-between">
        تعذّر فك هذا العنصر
        <Button type="button" variant="ghost" size="icon" onClick={onDelete} aria-label="حذف"><Trash2 className="w-4 h-4" /></Button>
      </div>
    );
  return (
    <div className="rounded-xl border bg-card p-4 space-y-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-semibold truncate">{i.title}</p>
          {i.category && <span className="inline-block mt-1 rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">{i.category}</span>}
        </div>
        <div className="flex shrink-0">
          <Button type="button" variant="ghost" size="icon" className="h-8 w-8" onClick={onEdit} aria-label="تعديل"><Pencil className="w-4 h-4" /></Button>
          <Button type="button" variant="ghost" size="icon" className="h-8 w-8 text-red-600" onClick={onDelete} aria-label="حذف"><Trash2 className="w-4 h-4" /></Button>
        </div>
      </div>
      {i.username && (
        <Field label="المستخدم / الإيميل" value={<span dir="ltr" className="truncate">{i.username}</span>}>
          <IconBtn label="نسخ المستخدم" onClick={() => copyText(i.username, toast, false)}><Copy className="w-3.5 h-3.5" /></IconBtn>
        </Field>
      )}
      {i.password && (
        <Field label="كلمة المرور" value={<span dir="ltr" className="font-mono truncate">{show ? i.password : "••••••••••"}</span>}>
          <IconBtn label={show ? "إخفاء" : "إظهار"} onClick={() => setShow((v) => !v)}>
            {show ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
          </IconBtn>
          <IconBtn label="نسخ كلمة المرور" onClick={() => copyText(i.password, toast, true)}><Copy className="w-3.5 h-3.5" /></IconBtn>
        </Field>
      )}
      {i.url && (
        <a href={safeUrl(i.url)} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 text-xs text-primary hover:underline truncate" dir="ltr">
          <ExternalLink className="w-3.5 h-3.5 shrink-0" /> {i.url}
        </a>
      )}
      {i.notes && <p className="text-xs text-muted-foreground whitespace-pre-line border-t pt-2">{i.notes}</p>}
    </div>
  );
}

function EntryDialog({
  initial, categories, onClose, onSave,
}: {
  initial: { id?: string; item: VaultItem };
  categories: string[];
  onClose: () => void;
  onSave: (item: VaultItem) => Promise<void>;
}) {
  const { toast } = useToast();
  const [item, setItem] = useState(initial.item);
  const [show, setShow] = useState(!initial.id);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof VaultItem) => (v: string) => setItem((x) => ({ ...x, [k]: v }));

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg" dir="rtl">
        <DialogHeader>
          <DialogTitle>{initial.id ? "تعديل الحساب" : "إضافة حساب"}</DialogTitle>
          <DialogDescription>يُشفَّر في متصفحك قبل الحفظ.</DialogDescription>
        </DialogHeader>
        <form
          className="space-y-3"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!item.title.trim()) return;
            setBusy(true);
            try {
              await onSave({ ...item, title: item.title.trim(), category: item.category.trim() });
            } catch (err) {
              toast({ variant: "destructive", description: (err as Error).message || "تعذّر الحفظ" });
            } finally {
              setBusy(false);
            }
          }}
        >
          <Labeled label="الاسم *"><Input value={item.title} onChange={(e) => set("title")(e.target.value)} placeholder="مثال: فيسبوك — صفحة المتجر" autoFocus /></Labeled>
          <Labeled label="التصنيف">
            <Input value={item.category} onChange={(e) => set("category")(e.target.value)} placeholder="تواصل اجتماعي، إيميلات، إعلانات…" list="vault-categories" />
            <datalist id="vault-categories">{categories.map((c) => <option key={c} value={c} />)}</datalist>
          </Labeled>
          <Labeled label="المستخدم / الإيميل / الرقم"><Input dir="ltr" value={item.username} onChange={(e) => set("username")(e.target.value)} autoComplete="off" /></Labeled>
          <Labeled label="كلمة المرور">
            <div className="flex gap-1.5">
              <Input dir="ltr" className="font-mono" type={show ? "text" : "password"} value={item.password} onChange={(e) => set("password")(e.target.value)} autoComplete="new-password" />
              <Button type="button" variant="outline" size="icon" onClick={() => setShow((v) => !v)} aria-label={show ? "إخفاء" : "إظهار"}>
                {show ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </Button>
              <Button type="button" variant="outline" size="icon" onClick={() => { set("password")(generatePassword()); setShow(true); }} aria-label="توليد كلمة مرور قوية" title="توليد كلمة مرور قوية">
                <Wand2 className="w-4 h-4" />
              </Button>
            </div>
          </Labeled>
          <Labeled label="الرابط"><Input dir="ltr" value={item.url} onChange={(e) => set("url")(e.target.value)} placeholder="https://" /></Labeled>
          <Labeled label="ملاحظات"><Textarea rows={3} value={item.notes} onChange={(e) => set("notes")(e.target.value)} placeholder="رموز احتياطية، سؤال الأمان، لمن هذا الحساب…" /></Labeled>
          <div className="flex gap-2 justify-end pt-1">
            <Button type="button" variant="outline" onClick={onClose}>إلغاء</Button>
            <Button type="submit" disabled={busy || !item.title.trim()}>
              {busy && <Loader2 className="w-4 h-4 animate-spin" />} حفظ
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function ChangePasswordDialog({
  keys, dek, onClose, onChanged,
}: {
  keys: VaultKeys;
  dek: CryptoKey;
  onClose: () => void;
  onChanged: (next: Awaited<ReturnType<typeof rewrapWithPassword>>) => void;
}) {
  const [current, setCurrent] = useState("");
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const issue = pw ? masterPasswordIssue(pw) : null;

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await unlockWithPassword(keys, current); // تأكيد أن من يغيّرها يعرف الحالية
      const next = await rewrapWithPassword(dek, pw);
      await changeVaultPassword(next);
      onChanged(next);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md" dir="rtl">
        <DialogHeader>
          <DialogTitle>تغيير كلمة السر الرئيسية</DialogTitle>
          <DialogDescription>مفتاح الاسترداد يبقى كما هو.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <PasswordInput value={current} onChange={setCurrent} placeholder="كلمة السر الحالية" autoFocus />
          <PasswordInput value={pw} onChange={setPw} placeholder="كلمة السر الجديدة" />
          {issue && <p className="text-xs text-amber-700">{issue}</p>}
          <PasswordInput value={pw2} onChange={setPw2} placeholder="أعد كتابة الجديدة" />
          {error && <p className="text-sm text-red-600">{error}</p>}
          <div className="flex gap-2 justify-end">
            <Button type="button" variant="outline" onClick={onClose}>إلغاء</Button>
            <Button type="button" disabled={busy || !current || !!issue || !pw || pw !== pw2} onClick={submit}>
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />} تغيير
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/* ───────────────────────── أدوات ───────────────────────── */

function Panel({ icon, title, children }: { icon: React.ReactNode; title: string; children: React.ReactNode }) {
  return (
    <div className="mx-auto max-w-md rounded-2xl border bg-card p-6 space-y-4 shadow-sm">
      <div className="flex items-center gap-3">
        <span className="w-11 h-11 rounded-xl bg-muted flex items-center justify-center">{icon}</span>
        <h2 className="text-lg font-bold">{title}</h2>
      </div>
      {children}
    </div>
  );
}

function PasswordInput({ value, onChange, placeholder, autoFocus }: { value: string; onChange: (v: string) => void; placeholder: string; autoFocus?: boolean }) {
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <Input
        type={show ? "text" : "password"}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        autoFocus={autoFocus}
        autoComplete="off"
        className="pe-10"
      />
      <button type="button" onClick={() => setShow((v) => !v)} className="absolute end-3 top-1/2 -translate-y-1/2 text-muted-foreground" aria-label={show ? "إخفاء" : "إظهار"}>
        {show ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
      </button>
    </div>
  );
}

function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-full border px-3 py-1 text-xs transition-colors ${on ? "bg-primary text-primary-foreground border-primary" : "hover:bg-muted"}`}
    >
      {children}
    </button>
  );
}

function Field({ label, value, children }: { label: string; value: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="space-y-0.5">
      <p className="text-[11px] text-muted-foreground">{label}</p>
      <div className="flex items-center gap-1 rounded-md bg-muted/50 px-2 py-1 text-sm">
        <div className="flex-1 min-w-0 flex">{value}</div>
        {children}
      </div>
    </div>
  );
}

function IconBtn({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} aria-label={label} title={label} className="shrink-0 rounded p-1 text-muted-foreground hover:text-foreground hover:bg-background">
      {children}
    </button>
  );
}

function Labeled({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1">
      <label className="text-xs font-medium">{label}</label>
      {children}
    </div>
  );
}

/** يفتح الروابط المكتوبة بلا بروتوكول ويمنع javascript: وما شابه. */
function safeUrl(url: string) {
  const u = url.trim();
  if (/^https?:\/\//i.test(u)) return u;
  if (/^[a-z]+:/i.test(u)) return "#";
  return `https://${u}`;
}

/** نسخ إلى الحافظة؛ كلمات المرور تُمسح من الحافظة بعد 30 ثانية (إن سمح المتصفح). */
async function copyText(text: string, toast: ReturnType<typeof useToast>["toast"], secret: boolean) {
  try {
    await navigator.clipboard.writeText(text);
    toast({ description: secret ? "نُسخت — ستُمسح من الحافظة بعد 30 ثانية" : "نُسخ" });
    if (secret)
      window.setTimeout(async () => {
        try {
          if ((await navigator.clipboard.readText()) === text) await navigator.clipboard.writeText("");
        } catch {
          // المتصفح لا يسمح بالقراءة — نمسح على أي حال
          navigator.clipboard.writeText("").catch(() => {});
        }
      }, CLIPBOARD_CLEAR_MS);
  } catch {
    toast({ variant: "destructive", description: "تعذّر النسخ" });
  }
}
