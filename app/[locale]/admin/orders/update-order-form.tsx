"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import * as z from "zod";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
    Form,
    FormControl,
    FormField,
    FormItem,
    FormLabel,
    FormMessage,
} from "@/components/ui/form";
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from "@/components/ui/select";
import OrderItemAddons, { type AddonOption, type DraftAddon } from "@/components/admin/order-item-addons";
import { getOrderItemOptions, searchOrderProducts, updateOrder } from "@/lib/actions/order.actions";
import { updateOrderSchema } from "@/lib/validators";
import { useToast } from "@/hooks/use-toast";
import { Loader2, Plus, Search, Trash2 } from "lucide-react";
import { computeLineTotal } from "@/lib/pricing";
import { formatCurrency } from "@/lib/utils";

type Order = z.infer<typeof updateOrderSchema>;
type CatalogProduct = Awaited<ReturnType<typeof searchOrderProducts>>[number];
type DraftItem = {
    productId: string;
    name: string;
    qty: number;
    price: number;
    offersSnapshot?: string | null;
    lineTotal?: number | null;
    selectedColor?: string | null;
    catalog?: CatalogProduct;
    /** إضافات المنتج (حذف المنتج يحذف إضافاته). كمية المنتج صفر = «إضافات فقط». */
    addons?: DraftAddon[];
};

export default function UpdateOrderForm({
    order,
    setOpen,
}: {
    order: any;
    setOpen: (open: boolean) => void;
}) {
    const t = useTranslations("Admin");
    const tItems = useTranslations("Admin.Orders.EditItems");
    const tCheckout = useTranslations("Checkout");
    const { toast } = useToast();
    const router = useRouter();
    const [isPending, startTransition] = useTransition();
    const [initialItems] = useState<DraftItem[]>(() => (order.orderitems ?? []).map((item: DraftItem) => ({
        ...item, qty: item.qty ?? 1, price: Number(item.price),
        lineTotal: item.lineTotal == null ? null : Number(item.lineTotal),
    })));
    const [items, setItems] = useState(initialItems);
    const [isPriceManual, setIsPriceManual] = useState(false);
    const [showSearch, setShowSearch] = useState(false);
    const [query, setQuery] = useState("");
    const [results, setResults] = useState<CatalogProduct[] | null>(null);
    const [isSearching, startSearch] = useTransition();
    const [itemOptions, setItemOptions] = useState<Record<string, { colors: string[]; addons: AddonOption[] }>>({});
    const itemIds = items.map(item => item.productId).sort().join(",");
    useEffect(() => {
        if (!itemIds) return;
        let active = true;
        // غير حاجز: تعذّر الجلب يُخفي أزرار الإلحاق فقط، ويبقى تعديل الإضافات المحفوظة.
        getOrderItemOptions(itemIds.split(",")).then(options => { if (active) setItemOptions(options); }).catch(() => {});
        return () => { active = false; };
    }, [itemIds]);
    const addonsSum = (item: DraftItem) => (item.addons ?? []).reduce((s, a) => s + Number(a.price) * a.qty, 0);
    const subtotal = (lines: DraftItem[]) => lines.reduce(
        (sum, item) => sum + (item.lineTotal ?? item.price * item.qty) + addonsSum(item), 0,
    );

    const form = useForm<Order>({
        resolver: zodResolver(updateOrderSchema) as any,
        defaultValues: {
            id: order.id,
            fullName: order.fullName,
            phoneNumber: order.phoneNumber,
            governorate: order.governorate,
            address: order.address,
            quantity: order.quantity,
            totalPrice: order.totalPrice,
            shippingPrice: order.shippingPrice ?? "0",
            status: order.status,
            actualShippingCost: order.actualShippingCost ?? "0",
            notes: order.notes ?? "",
            deliveryTrackingId: order.deliveryTrackingId ?? "",
        },
    });

    const changeItems = (next: DraftItem[]) => {
        setItems(next);
        if (!isPriceManual) {
            const total = Number(order.totalPrice) + subtotal(next) - subtotal(initialItems);
            form.setValue("totalPrice", Math.max(0, Math.round(total * 100) / 100).toFixed(2));
        }
        form.setValue("quantity", next.reduce((sum, item) => sum + item.qty, 0));
    };

    const handleQtyChange = (item: DraftItem, qty: number) => {
        const original = initialItems.find(initial => initial.productId === item.productId);
        const lineTotal = original && original.qty === qty ? original.lineTotal : computeLineTotal({
            quantity: qty, unitPrice: item.price, offers: item.offersSnapshot,
        });
        changeItems(items.map(line => line.productId === item.productId ? { ...line, qty, lineTotal } : line));
    };

    const handleAddonsChange = (item: DraftItem, addons: DraftAddon[]) =>
        changeItems(items.map(line => line.productId === item.productId ? { ...line, addons } : line));

    const search = () => {
        const name = query.trim();
        if (!name || isSearching || isPending) return;
        setResults(null);
        startSearch(async () => {
            try {
                setResults(await searchOrderProducts(name));
            } catch {
                toast({ variant: "destructive", title: tItems("searchFailed") });
            }
        });
    };

    const addProduct = (product: CatalogProduct) => {
        if (items.some(item => item.productId === product.id)) return;
        const original = initialItems.find(item => item.productId === product.id);
        changeItems([...items, original ?? {
            productId: product.id, name: product.name, qty: 1, price: product.price,
            offersSnapshot: product.offers, lineTotal: product.price, catalog: product,
            selectedColor: product.colors.length === 1 ? product.colors[0] : null,
        }]);
    };

    const removedIds = initialItems.filter(item => !items.some(line => line.productId === item.productId))
        .map(item => item.productId);
    // اللون يُختار للمنتج المضاف الآن، ولبند كان «إضافات فقط» بلا لون ثم أُعيد منتجه.
    const colorsFor = (item: DraftItem): string[] => {
        if (item.qty === 0) return [];
        if (item.catalog) return item.catalog.colors;
        const initial = initialItems.find(line => line.productId === item.productId);
        return initial?.qty === 0 && !initial.selectedColor ? itemOptions[item.productId]?.colors ?? [] : [];
    };
    const missingColor = items.some(item => colorsFor(item).length && !item.selectedColor);
    const emptyLine = items.some(item => item.qty === 0 && !item.addons?.length);

    const onSubmit = (values: Order) => {
        if (isPending || missingColor || emptyLine) return;
        startTransition(async () => {
            const orderItems = items.filter(item => !item.catalog &&
                initialItems.find(initial => initial.productId === item.productId)?.qty !== item.qty)
                .map(({ productId, qty, selectedColor }) => ({ productId, qty, selectedColor }));
            const addedOrderItems = items.filter(item => item.catalog)
                .map(({ productId, qty, selectedColor }) => ({ productId, qty, selectedColor }));
            // إضافات المنتجات المحذوفة تُحذف معها في الخادم.
            const savedAddons = new Map(initialItems.filter(item => !removedIds.includes(item.productId))
                .flatMap(item => (item.addons ?? []).map(a => [a.id, a.qty] as const)));
            const draftAddons = new Map(items.flatMap(item => (item.addons ?? []).map(a => [a.id, a.qty] as const)));
            const addonUpdates = [...savedAddons].filter(([id, qty]) => draftAddons.get(id) !== qty)
                .map(([id]) => ({ id, qty: draftAddons.get(id) ?? 0 }));
            const addonAdds = items.flatMap(item => (item.addons ?? []).filter(a => a.id.startsWith("new:"))
                .map(a => ({ productId: item.productId, addonId: a.addonId!, qty: a.qty })));
            const res = await updateOrder({
                ...values,
                orderItems,
                addedOrderItems,
                addonUpdates,
                addonAdds,
                removedProductIds: removedIds,
                recalculateTotal: !isPriceManual && (orderItems.length + addedOrderItems.length + removedIds.length + addonUpdates.length + addonAdds.length > 0),
            });

            if (!res.success) {
                toast({ variant: "destructive", title: "تعذّر الحفظ", description: res.message });
            } else {
                setOpen(false);
                router.refresh();
                toast({ title: "تم الحفظ", description: res.message });
            }
        });
    };

    const statuses = ['home', 'account', 'pending', 'completed', 'completedAccountant', 'returned', 'returnReceived', 'waiting', 'unavailable', 'banned', 'rescheduled', 'failed'];

    return (
        <Form {...form}>
            <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
                <FormField
                    control={form.control}
                    name="fullName"
                    render={({ field }) => (
                        <FormItem>
                            <FormLabel>{tCheckout("fullName")}</FormLabel>
                            <FormControl>
                                <Input placeholder={tCheckout("enterFullName")} {...field} />
                            </FormControl>
                            <FormMessage />
                        </FormItem>
                    )}
                />
                <FormField
                    control={form.control}
                    name="phoneNumber"
                    render={({ field }) => (
                        <FormItem>
                            <FormLabel>{tCheckout("phoneNumber")}</FormLabel>
                            <FormControl>
                                <Input placeholder={tCheckout("phoneNumber")} {...field} />
                            </FormControl>
                            <FormMessage />
                        </FormItem>
                    )}
                />
                <FormField
                    control={form.control}
                    name="governorate"
                    render={({ field }) => (
                        <FormItem>
                            <FormLabel>{tCheckout("governorate")}</FormLabel>
                            <FormControl>
                                <Input placeholder={tCheckout("governorate")} {...field} />
                            </FormControl>
                            <FormMessage />
                        </FormItem>
                    )}
                />
                <FormField
                    control={form.control}
                    name="address"
                    render={({ field }) => (
                        <FormItem>
                            <FormLabel>{tCheckout("address")}</FormLabel>
                            <FormControl>
                                <Input placeholder={tCheckout("address")} {...field} />
                            </FormControl>
                            <FormMessage />
                        </FormItem>
                    )}
                />

                <section className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="text-sm font-medium">{tItems("title")}</h3>
                        <Button type="button" variant="outline" size="sm" disabled={isPending}
                            aria-expanded={showSearch} onClick={() => setShowSearch(!showSearch)}>
                            <Plus className="size-4" /> {tItems("add")}
                        </Button>
                    </div>
                    {showSearch && (
                        <div className="space-y-2 rounded-[10px] border bg-muted/30 p-3">
                            <div className="flex gap-2">
                                <Input aria-label={tItems("searchPlaceholder")} placeholder={tItems("searchPlaceholder")}
                                    value={query} maxLength={120} disabled={isSearching || isPending}
                                    onChange={event => { setQuery(event.target.value); setResults(null); }}
                                    onKeyDown={event => {
                                        if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                                            event.preventDefault();
                                            search();
                                        }
                                    }} />
                                <Button type="button" variant="outline" onClick={search}
                                    disabled={!query.trim() || isSearching || isPending}>
                                    {isSearching ? <Loader2 className="size-4 animate-spin" /> : <Search className="size-4" />}
                                    {tItems("search")}
                                </Button>
                            </div>
                            {results?.length === 0 && <p role="status" className="text-sm text-muted-foreground">{tItems("noResults")}</p>}
                            {!!results?.length && (
                                <ul className="max-h-52 divide-y overflow-y-auto rounded-[10px] border bg-background">
                                    {results.map(product => {
                                        const added = items.some(item => item.productId === product.id);
                                        return (
                                            <li key={product.id} className="flex items-center justify-between gap-3 px-3 py-2">
                                                <div className="min-w-0">
                                                    <p className="break-words text-sm font-medium">{product.name}</p>
                                                    <p className="text-xs leading-5 text-muted-foreground">
                                                        {formatCurrency(product.price)} · {tItems("available", { count: product.available })}
                                                    </p>
                                                </div>
                                                <Button type="button" variant="outline" size="sm" disabled={added || isPending}
                                                    onClick={() => addProduct(product)}>
                                                    {tItems(added ? "added" : "choose")}
                                                </Button>
                                            </li>
                                        );
                                    })}
                                </ul>
                            )}
                        </div>
                    )}
                    {items.length > 0 && (
                        <div className="rounded-lg border divide-y">
                            {items.map(item => (
                                <div key={item.productId} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                                    <div className="min-w-0 flex-1">
                                        <p className={`break-words text-sm ${item.qty === 0 ? "text-muted-foreground line-through" : ""}`}>{item.name}</p>
                                        {item.catalog && <p className="text-xs leading-5 text-muted-foreground">
                                            {formatCurrency(item.lineTotal ?? item.price * item.qty)}
                                        </p>}
                                    </div>
                                    {colorsFor(item).length > 0 && (
                                        <Select value={item.selectedColor ?? ""} disabled={isPending}
                                            onValueChange={selectedColor => setItems(lines => lines.map(line =>
                                                line.productId === item.productId ? { ...line, selectedColor } : line))}>
                                            <SelectTrigger className="w-32" aria-label={tItems("color")}>
                                                <SelectValue placeholder={tItems("color")} />
                                            </SelectTrigger>
                                            <SelectContent>
                                                {colorsFor(item).map(color => <SelectItem key={color} value={color}>{color}</SelectItem>)}
                                            </SelectContent>
                                        </Select>
                                    )}
                                    <Input
                                        type="number"
                                        min={1}
                                        max={2147483647}
                                        aria-label={t("quantity")}
                                        disabled={isPending || item.qty === 0}
                                        className="w-20 text-center"
                                        value={item.qty}
                                        onChange={e => handleQtyChange(item, Math.min(2147483647, Math.max(1, parseInt(e.target.value) || 1)))}
                                    />
                                    <Button
                                        type="button"
                                        variant="ghost"
                                        size="icon"
                                        className="h-8 w-8 shrink-0 text-destructive hover:text-destructive"
                                        title={t("delete")}
                                        aria-label={t("delete")}
                                        disabled={items.length <= 1 || isPending}
                                        onClick={() => changeItems(items.filter(line => line.productId !== item.productId))}
                                    >
                                        <Trash2 className="h-4 w-4" />
                                    </Button>
                                    <OrderItemAddons
                                        addons={item.addons ?? []}
                                        options={itemOptions[item.productId]?.addons ?? []}
                                        addonsOnly={item.qty === 0}
                                        disabled={isPending}
                                        onChange={addons => handleAddonsChange(item, addons)}
                                        onAddonsOnlyChange={only => handleQtyChange(item, only ? 0
                                            : initialItems.find(initial => initial.productId === item.productId)?.qty || 1)}
                                    />
                                </div>
                            ))}
                        </div>
                    )}
                    {missingColor && <p className="text-xs text-amber-700 dark:text-amber-400">{tItems("colorRequired")}</p>}
                </section>

                <FormField
                    control={form.control}
                    name="totalPrice"
                    render={({ field }) => (
                        <FormItem>
                            <FormLabel>
                                {t("price")}
                                {!isPriceManual && (
                                    <span className="text-xs text-muted-foreground mr-2">(محسوب تلقائياً)</span>
                                )}
                                {isPriceManual && (
                                    <span className="text-xs text-amber-600 mr-2">(يدوي)</span>
                                )}
                            </FormLabel>
                            <FormControl>
                                <Input
                                    placeholder={t("price")}
                                    {...field}
                                    onChange={(e) => {
                                        field.onChange(e);
                                        setIsPriceManual(true);
                                    }}
                                />
                            </FormControl>
                            <FormMessage />
                        </FormItem>
                    )}
                />

                <FormField
                    control={form.control}
                    name="status"
                    render={({ field }) => (
                        <FormItem>
                            <FormLabel>{t("status")}</FormLabel>
                            <Select onValueChange={field.onChange} defaultValue={field.value}>
                                <FormControl>
                                    <SelectTrigger>
                                        <SelectValue placeholder={t("Orders.selectStatus")} />
                                    </SelectTrigger>
                                </FormControl>
                                <SelectContent>
                                    {statuses.map((status) => (
                                        <SelectItem key={status} value={status}>
                                            {t(`Orders.Status.${status}`)}
                                        </SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                            <FormMessage />
                        </FormItem>
                    )}
                />

                <FormField
                    control={form.control}
                    name="notes"
                    render={({ field }) => (
                        <FormItem>
                            <FormLabel>{t("notes")}</FormLabel>
                            <FormControl>
                                <textarea
                                    className="flex min-h-[80px] w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
                                    placeholder={t("enterNotes")}
                                    {...field}
                                    value={field.value || ''}
                                />
                            </FormControl>
                            <FormMessage />
                        </FormItem>
                    )}
                />

                <FormField
                    control={form.control}
                    name="actualShippingCost"
                    render={({ field }) => (
                        <FormItem>
                            <FormLabel>{t("actualShippingCost")}</FormLabel>
                            <FormControl>
                                <Input placeholder={t("actualShippingCost")} {...field} />
                            </FormControl>
                            <FormMessage />
                        </FormItem>
                    )}
                />

                <FormField
                    control={form.control}
                    name="deliveryTrackingId"
                    render={({ field }) => (
                        <FormItem>
                            <FormLabel>رقم تتبّع التوصيل</FormLabel>
                            <FormControl>
                                <Input
                                    placeholder="رقم الباركود (اختياري)"
                                    {...field}
                                    value={field.value ?? ""}
                                    className="font-mono"
                                />
                            </FormControl>
                            <FormMessage />
                        </FormItem>
                    )}
                />

                <div className="flex justify-end pt-4">
                    <Button type="submit" disabled={isPending || missingColor || emptyLine}>
                        {isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                        {t("Orders.update")}
                    </Button>
                </div>
            </form>
        </Form>
    );
}
