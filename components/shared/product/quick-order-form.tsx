"use client";

import { useState, useTransition } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import * as z from "zod";
import { useTranslations } from "next-intl";
import { insertOrderSchema } from "@/lib/validators";
import { iraqGovernorates } from "@/lib/constants";
import { createQuickOrder } from "@/lib/actions/order.actions";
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
import { useToast } from "@/hooks/use-toast";
import { Minus, Plus, Loader2, ArrowRight } from "lucide-react";
import { Product } from "@/types";
import { useRouter } from "next/navigation";
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from "@/components/ui/select";
import { computeOrderPricing } from "@/lib/pricing";
import { AddonsPicker, OrderSummary } from "./addons-picker";

interface QuickOrderFormProps {
    product: Product;
    /** المتبقي فعلاً (stock ناقص ما خرج من المستودع) — وليس product.stock */
    availableStock: number;
}

export function QuickOrderForm({ product, availableStock }: QuickOrderFormProps) {
    const { toast } = useToast();
    const router = useRouter();
    const [isPending, startTransition] = useTransition();
    const tCheckout = useTranslations("Checkout");
    const tGov = useTranslations("Governorates");
    const tAuth = useTranslations("Auth");

    const form = useForm<z.infer<typeof insertOrderSchema>>({
        resolver: zodResolver(insertOrderSchema) as any,
        defaultValues: {
            fullName: "",
            phoneNumber: "",
            governorate: "",
            address: "",
            quantity: 1,
            selectedColor: product.colors && product.colors.length > 0 ? product.colors[0] : "",
        },
    });

    const quantity = form.watch("quantity") as number;

    // الإضافات: { addonId: العدد } — تظهر فقط إن كان للمنتج إضافات مفعّلة.
    const addons = product.addons ?? [];
    const [addonQty, setAddonQty] = useState<Record<string, number>>({});
    const productTotal = computeOrderPricing({
        quantity, unitPrice: Number(product.price), shippingPrice: 0, offers: product.offers,
    }).itemsPrice;
    const addonsTotal = addons.reduce((sum, a) => sum + Number(a.price) * (addonQty[a.id] ?? 0), 0);

    // عند نفاد المتبقي (صفر أو سالب بسبب تأخّر إدخال دفعة) نعود إلى مجموع
    // الدفعات حتى لا يتعطّل اختيار الكمية على منتج ما زال يُباع فعلياً.
    const maxQty = availableStock > 0 ? availableStock : Number(product.stock);

    const incrementQty = () => {
        if (quantity < maxQty) {
            form.setValue("quantity", quantity + 1);
        }
    };

    const decrementQty = () => {
        if (quantity > 1) {
            form.setValue("quantity", quantity - 1);
        }
    };

    function onSubmit(data: z.infer<typeof insertOrderSchema>) {
        startTransition(async () => {
            const selection = Object.entries(addonQty)
                .filter(([, qty]) => qty > 0)
                .map(([addonId, qty]) => ({ addonId, qty }));
            const res = await createQuickOrder(data, product.id, selection);

            if (!res.success) {
                toast({
                    variant: "destructive",
                    title: "تنبيه",
                    description: res.message,
                });
                return;
            }

            if (res.redirectTo) {
                router.push(res.redirectTo);
            }
        });
    }

    return (
        <div className="w-full">
            <h3 className="text-2xl lg:text-3xl font-serif font-medium mb-8 text-slate-900">
                {tCheckout("secureOrder")}
            </h3>

            <Form {...form}>
                <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-5">


                    <FormField
                        control={form.control}
                        name="fullName"
                        render={({ field }) => (
                            <FormItem className="space-y-2">
                                <FormLabel className="text-xs font-bold uppercase tracking-widest text-slate-500 ml-1">{tCheckout("fullName")}</FormLabel>
                                <FormControl>
                                    <Input
                                        placeholder={tCheckout("enterFullName")}
                                        {...field}
                                        className="bg-white/60 border-transparent h-14 rounded-2xl px-5 text-slate-900 placeholder:text-slate-400 focus:bg-white focus:ring-2 focus:ring-slate-900/10 focus:border-transparent transition-all shadow-sm"
                                    />
                                </FormControl>
                                <FormMessage />
                            </FormItem>
                        )}
                    />

                    <div className="grid grid-cols-2 gap-4">
                        <FormField
                            control={form.control}
                            name="phoneNumber"
                            render={({ field }) => (
                                <FormItem className="space-y-2">
                                    <FormLabel className="text-xs font-bold uppercase tracking-widest text-slate-500 ml-1">{tCheckout("phoneNumber")}</FormLabel>
                                    <FormControl>
                                        <Input
                                            placeholder={tCheckout("enterPhone")}
                                            {...field}
                                            className="bg-white/60 border-transparent h-14 rounded-2xl px-5 text-slate-900 placeholder:text-slate-400 focus:bg-white focus:ring-2 focus:ring-slate-900/10 focus:border-transparent transition-all shadow-sm"
                                        />
                                    </FormControl>
                                    <FormMessage />
                                </FormItem>
                            )}
                        />
                        <FormField
                            control={form.control}
                            name="governorate"
                            render={({ field }) => (
                                <FormItem className="space-y-2">
                                    <FormLabel className="text-xs font-bold uppercase tracking-widest text-slate-500 ml-1">{tCheckout("governorate")}</FormLabel>
                                    <Select onValueChange={field.onChange} defaultValue={field.value}>
                                        <FormControl>
                                            <SelectTrigger className="bg-white/60 border-transparent h-14 rounded-2xl px-5 text-slate-900 focus:ring-2 focus:ring-slate-900/10 transition-all shadow-sm">
                                                <SelectValue placeholder={tCheckout("enterGovernorate")} />
                                            </SelectTrigger>
                                        </FormControl>
                                        <SelectContent>
                                            {iraqGovernorates.map((gov) => (
                                                <SelectItem key={gov} value={gov}>
                                                    {tGov(gov)}
                                                </SelectItem>
                                            ))}
                                        </SelectContent>
                                    </Select>
                                    <FormMessage />
                                </FormItem>
                            )}
                        />
                    </div>

                    <FormField
                        control={form.control}
                        name="address"
                        render={({ field }) => (
                            <FormItem className="space-y-2">
                                <FormLabel className="text-xs font-bold uppercase tracking-widest text-slate-500 ml-1">{tCheckout("address")}</FormLabel>
                                <FormControl>
                                    <Input
                                        placeholder={tCheckout("enterAddress")}
                                        {...field}
                                        className="bg-white/60 border-transparent h-14 rounded-2xl px-5 text-slate-900 placeholder:text-slate-400 focus:bg-white focus:ring-2 focus:ring-slate-900/10 focus:border-transparent transition-all shadow-sm"
                                    />
                                </FormControl>
                                <FormMessage />
                            </FormItem>
                        )}
                    />

                    {/* Color Selection */}
                    {product.colors && product.colors.length > 0 && (
                        <FormField
                            control={form.control}
                            name="selectedColor"
                            render={({ field }) => (
                                <FormItem className="space-y-2">
                                    <FormLabel className="text-xs font-bold uppercase tracking-widest text-slate-500 ml-1">{tCheckout("selectColor")}</FormLabel>
                                    <Select onValueChange={field.onChange} defaultValue={field.value ?? undefined}>
                                        <FormControl>
                                            <SelectTrigger className="bg-white/60 border-transparent h-14 rounded-2xl px-5 text-slate-900 focus:ring-2 focus:ring-slate-900/10 transition-all shadow-sm">
                                                <SelectValue placeholder={tCheckout("selectColorPlaceholder")} />
                                            </SelectTrigger>
                                        </FormControl>
                                        <SelectContent>
                                            {product.colors.map((color) => (
                                                <SelectItem key={color} value={color}>
                                                    {color}
                                                </SelectItem>
                                            ))}
                                        </SelectContent>
                                    </Select>
                                    <FormMessage />
                                </FormItem>
                            )}
                        />
                    )}

                    <FormField
                        control={form.control}
                        name="quantity"
                        render={({ field }) => (
                            <FormItem className="space-y-2">
                                <FormLabel className="text-xs font-bold uppercase tracking-widest text-slate-500 ml-1">{tCheckout("quantity")}</FormLabel>
                                <FormControl>
                                    <div className="flex items-center justify-between bg-white/60 border border-transparent rounded-2xl p-1.5 shadow-sm h-14">
                                        <Button
                                            type="button"
                                            variant="ghost"
                                            size="icon"
                                            onClick={decrementQty}
                                            disabled={quantity <= 1}
                                            className="h-11 w-11 rounded-xl hover:bg-white text-slate-600"
                                        >
                                            <Minus className="w-5 h-5" />
                                        </Button>
                                        <span className="text-slate-900 font-bold text-xl">{quantity}</span>
                                        <Button
                                            type="button"
                                            variant="ghost"
                                            size="icon"
                                            onClick={incrementQty}
                                            disabled={quantity >= maxQty}
                                            className="h-11 w-11 rounded-xl hover:bg-white text-slate-600"
                                        >
                                            <Plus className="w-5 h-5" />
                                        </Button>
                                        <Input type="hidden" {...field} value={field.value as number} />
                                    </div>
                                </FormControl>
                                <FormMessage />
                            </FormItem>
                        )}
                    />

                    {addons.length > 0 && (
                        <>
                            <AddonsPicker addons={addons} value={addonQty} onChange={setAddonQty} disabled={isPending} />
                            <OrderSummary
                                productLabel={`المنتج × ${quantity}`}
                                productTotal={productTotal}
                                addonsTotal={addonsTotal}
                                shipping={Number(product.shippingPrice)}
                            />
                        </>
                    )}

                    <Button
                        type="submit"
                        className="w-full h-16 rounded-2xl bg-slate-900 hover:bg-slate-800 text-white font-medium text-lg shadow-xl shadow-slate-900/20 transition-all duration-300 transform hover:-translate-y-1 hover:shadow-slate-900/30 flex items-center justify-center gap-2 group mt-4"
                        disabled={isPending}
                    >
                        {isPending ? (
                            <>
                                <Loader2 className="mr-2 h-5 w-5 animate-spin" />
                                {tAuth("submittingButton")}
                            </>
                        ) : (
                            <>
                                {tCheckout("placeOrderButton")} <ArrowRight className="w-5 h-5 group-hover:translate-x-1 transition-transform" />
                            </>
                        )}
                    </Button>
                </form>
            </Form>
        </div>
    );
}
