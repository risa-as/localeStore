"use client";
import { useToast } from "@/hooks/use-toast";
import { productDefaultValues } from "@/lib/constants";
import { insertProductSchema, updateProductSchema } from "@/lib/validators";
import { Product } from "@/types";
import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import {
  ControllerRenderProps,
  Resolver,
  SubmitHandler,
  useForm,
} from "react-hook-form";
import { z } from "zod";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "../ui/form";
import slugify from "slugify";
import { Input } from "../ui/input";
import { Button } from "../ui/button";
import { createProduct, updateProduct } from "@/lib/actions/product.actions";
import RelatedProductsPicker from "./related-products-picker";
import ProductAddonsEditor from "./product-addons-editor";
import ProductDescriptionEditor from "./product-description-editor";
import { Card, CardContent } from "../ui/card";
import Image from "next/image";
import Link from "next/link";
import { Checkbox } from "../ui/checkbox";
import { UploadButton } from "@/lib/uploadthing";
import { useTranslations } from "next-intl";
import { X } from "lucide-react";
import { useEffect, useState } from "react";

type ProductFormValues =
  | z.infer<typeof insertProductSchema>
  | z.infer<typeof updateProductSchema>;

/** تحويل النص المكتوب إلى مصفوفة ألوان — يقبل الفاصلة اللاتينية والعربية */
function parseColors(text: string): string[] {
  return text
    .split(/[,،]/)
    .map((color) => color.trim())
    .filter((color) => color.length > 0);
}

/**
 * حقل الألوان.
 *
 * لا يصحّ ربط الحقل مباشرة بالمصفوفة: كتابة فاصلة تُنتج عنصراً فارغاً تحذفه
 * التصفية، فتختفي الفاصلة فور كتابتها ويتعذّر الفصل بين الألوان. لذلك نحتفظ
 * بالنص الخام كما يكتبه المستخدم ونشتق منه المصفوفة للنموذج فقط.
 */
function ColorsInput({
  value,
  onChange,
  placeholder,
}: {
  value: string[] | undefined;
  onChange: (colors: string[]) => void;
  placeholder?: string;
}) {
  const [text, setText] = useState(() => (value ?? []).join("، "));

  // مزامنة من الخارج فقط (تحميل منتج للتعديل أو إعادة ضبط النموذج): أثناء
  // الكتابة يطابق النص المحلي القيمة الواردة فلا يُمسّ ما يكتبه المستخدم.
  useEffect(() => {
    const incoming = (value ?? []).join("\0");
    if (parseColors(text).join("\0") !== incoming) {
      setText((value ?? []).join("، "));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  return (
    <Input
      placeholder={placeholder}
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        onChange(parseColors(e.target.value));
      }}
    />
  );
}

const ProductForm = ({
  product,
  productId,
  categories,
  type,
}: {
  type: "Create" | "Update";
  product?: Product;
  productId?: string;
  categories: { id: string; name: string }[];
}) => {
  const router = useRouter();
  const { toast } = useToast();
  const t = useTranslations('AdminProduct');

  const form = useForm<ProductFormValues>({
    resolver: zodResolver(
      type === "Update" ? updateProductSchema : insertProductSchema
    ) as Resolver<ProductFormValues>,
    defaultValues:
      product && type === "Update"
        ? ({ ...product, addons: product.addons ?? [] } as ProductFormValues)
        : (productDefaultValues as unknown as ProductFormValues),
  });
  const onSubmit: SubmitHandler<ProductFormValues> = async (values) => {
    // On Create Product
    if (type === "Create") {
      const res = await createProduct(values);
      if (!res.success) {
        toast({
          variant: "destructive",
          description: res.message,
        });
      } else {
        toast({
          description: res.message,
        });
        router.push("/admin/products");
      }
    }
    // On Update Product
    if (type === "Update") {
      if (!productId) {
        router.push("/admin/products");
        return;
      }
      const res = await updateProduct({ ...values, id: productId });
      if (!res.success) {
        toast({
          variant: "destructive",
          description: res.message,
        });
      } else {
        toast({
          description: res.message,
        });
        router.push("/admin/products");
      }
    }
  };
  const images = form.watch("images");
  const isFeatured = form.watch("isFeatured");
  const banner = form.watch("banner");
  const addons = form.watch("addons");

  return (
    <Form {...form}>
      <form
        method="POST"
        onSubmit={form.handleSubmit(onSubmit)}
        className="space-y-8"
      >
        <div className="space-y-8">
          <div className="flex flex-col md:flex-row gap-5">
            {/* Name */}
            <FormField
              control={form.control}
              name="name"
              render={({
                field,
              }: {
                field: ControllerRenderProps<
                  z.infer<typeof insertProductSchema>,
                  "name"
                >;
              }) => (
                <FormItem className="w-full">
                  <FormLabel>{t('name')}</FormLabel>
                  <FormControl>
                    <Input placeholder={t('placeholderName')} {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            {/* Slug */}
            <FormField
              control={form.control}
              name="slug"
              render={({
                field,
              }: {
                field: ControllerRenderProps<
                  z.infer<typeof insertProductSchema>,
                  "slug"
                >;
              }) => (
                <FormItem className="w-full">
                  <FormLabel>{t('slug')}</FormLabel>
                  <FormControl>
                    <div className="relative">
                      <Input placeholder={t('placeholderSlug')} {...field} />
                      <Button
                        type="button"
                        className="bg-gray-500 hover:bg-gray-600 text-white px-4 py-2 mt-2"
                        onClick={() => {
                          form.setValue(
                            "slug",
                            slugify(form.getValues("name"), { lower: true })
                          );
                        }}
                      >
                        {t('buttonGenerate')}
                      </Button>
                    </div>
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
          </div>
          <FormField control={form.control} name="relatedProductIds" render={({ field }) => (
            <FormItem>
              <RelatedProductsPicker value={field.value} onChange={field.onChange} productId={productId} disabled={form.formState.isSubmitting} />
              <FormMessage />
            </FormItem>
          )} />
          <div className="flex flex-col md:flex-row gap-5">
            {/* Categories - multi-select checkboxes */}
            <FormField
              control={form.control}
              name="categories"
              render={() => (
                <FormItem className="w-full">
                  <FormLabel>{t('category')}</FormLabel>
                  <div className="flex flex-wrap gap-3 p-3 border rounded-md min-h-[48px]">
                    {categories.map((category) => (
                      <FormField
                        key={category.id}
                        control={form.control}
                        name="categories"
                        render={({ field }) => (
                          <FormItem className="flex items-center gap-2 space-y-0">
                            <FormControl>
                              <Checkbox
                                checked={field.value?.includes(category.name)}
                                onCheckedChange={(checked) => {
                                  const current = field.value || [];
                                  if (checked) {
                                    field.onChange([...current, category.name]);
                                  } else {
                                    field.onChange(
                                      current.filter((c: string) => c !== category.name)
                                    );
                                  }
                                }}
                              />
                            </FormControl>
                            <FormLabel className="font-normal cursor-pointer">
                              {category.name}
                            </FormLabel>
                          </FormItem>
                        )}
                      />
                    ))}
                    {categories.length === 0 && (
                      <p className="text-sm text-muted-foreground">{t('placeholderCategory')}</p>
                    )}
                  </div>
                  <FormMessage />
                </FormItem>
              )}
            />
            {/* Colors */}
            <FormField
              control={form.control}
              name="colors"
              render={({
                field,
              }: {
                field: ControllerRenderProps<
                  z.infer<typeof insertProductSchema>,
                  "colors"
                >;
              }) => (
                <FormItem className="w-full">
                  <FormLabel>{t('colors')}</FormLabel>
                  <FormControl>
                    <ColorsInput
                      placeholder={t('placeholderColors')}
                      value={field.value}
                      onChange={field.onChange}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            {/* Offers */}
            <FormField
              control={form.control}
              name="offers"
              render={({
                field,
              }: {
                field: ControllerRenderProps<
                  z.infer<typeof insertProductSchema>,
                  "offers"
                >;
              }) => (
                <FormItem className="w-full">
                  <FormLabel>{t('offers')}</FormLabel>
                  <FormControl>
                    <Input placeholder={t('placeholderOffers')} {...field} value={field.value || ""} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
          </div>
          <div className="flex flex-col md:flex-row gap-5">
            {/* Price */}
            <FormField
              control={form.control}
              name="price"
              render={({
                field,
              }: {
                field: ControllerRenderProps<
                  z.infer<typeof insertProductSchema>,
                  "price"
                >;
              }) => (
                <FormItem className="w-full">
                  <FormLabel>{t('price')}</FormLabel>
                  <FormControl>
                    <Input placeholder={t('placeholderPrice')} {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            {/* Cost Price */}
            <FormField
              control={form.control}
              name="costPrice"
              render={({
                field,
              }: {
                field: ControllerRenderProps<
                  z.infer<typeof insertProductSchema>,
                  "costPrice"
                >;
              }) => (
                <FormItem className="w-full">
                  <FormLabel>{t('costPrice')}</FormLabel>
                  <FormControl>
                    <Input placeholder={t('placeholderPrice')} {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            {/* Shipping Price */}
            <FormField
              control={form.control}
              name="shippingPrice"
              render={({
                field,
              }: {
                field: ControllerRenderProps<
                  z.infer<typeof insertProductSchema>,
                  "shippingPrice"
                >;
              }) => (
                <FormItem className="w-full">
                  <FormLabel>{t('shippingPrice')}</FormLabel>
                  <FormControl>
                    <Input placeholder={t('placeholderShippingPrice')} {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            {/* Stock */}
            <FormField
              control={form.control}
              name="stock"
              render={({
                field,
              }: {
                field: ControllerRenderProps<
                  z.infer<typeof insertProductSchema>,
                  "stock"
                >;
              }) => (
                <FormItem className="w-full">
                  <FormLabel>{t('stock')}</FormLabel>
                  <FormControl>
                    <Input
                      placeholder={t('placeholderStock')}
                      {...field}
                      // عند التعديل: الكمية تُدار من صفحة الدفعات فقط، حتى يبقى
                      // مخزون المنتج مطابقاً لمجموع الدفعات.
                      disabled={type === "Update"}
                    />
                  </FormControl>
                  {type === "Update" && (
                    <p className="text-xs text-muted-foreground">
                      الكمية تُدار من صفحة{" "}
                      <Link
                        href="/admin/batches"
                        className="text-primary hover:underline"
                      >
                        الدفعات
                      </Link>{" "}
                      — أضِف دفعة جديدة لزيادة المخزون.
                    </p>
                  )}
                  <FormMessage />
                </FormItem>
              )}
            />
          </div>
          <div className="upload-field flex flex-col md:flex-row gap-5">
            {/* Image */}
            <FormField
              control={form.control}
              name="images"
              render={() => (
                <FormItem className="w-full">
                  <FormLabel>{t('images')}</FormLabel>
                  <Card>
                    <CardContent className="space-y-2 mt-2 min-h-48">
                      <div className="flex-start space-x-2">
                        {images.map((image: string) => (
                          <div key={image} className="relative w-20 h-20">
                            <Image
                              src={image}
                              alt="product image"
                              className="w-full h-full object-cover object-center rounded-sm"
                              width={100}
                              height={100}
                            />
                            <Button
                              type="button"
                              className="absolute top-0 right-0 p-1 h-6 w-6 rounded-full bg-rose-500 hover:bg-rose-600 text-white"
                              onClick={() => {
                                form.setValue(
                                  "images",
                                  images.filter((img) => img !== image)
                                );
                              }}
                            >
                              <X className="w-4 h-4" />
                            </Button>
                          </div>
                        ))}
                        <FormControl>
                          <UploadButton
                            endpoint="imageUploader"
                            onClientUploadComplete={(
                              res: { url: string }[]
                            ) => {
                              const newUrls = res.map((r) => r.url);
                              form.setValue("images", [...images, ...newUrls]);
                            }}
                            onUploadError={(error: Error) => {
                              toast({
                                variant: "destructive",
                                description: `ERROR! ${error.message}`,
                              });
                            }}
                          />
                        </FormControl>
                      </div>
                    </CardContent>
                  </Card>
                  <FormMessage />
                </FormItem>
              )}
            />
          </div>
          <div className="upload-field">
            {/* Featured */}
            {t('featuredProduct')}
            <Card>
              <CardContent className="space-y-2 mt-2">
                <FormField
                  control={form.control}
                  name="isFeatured"
                  render={({ field }) => (
                    <FormItem className="space-x-2 items-center">
                      <FormControl>
                        <Checkbox
                          checked={field.value}
                          onCheckedChange={field.onChange}
                        />
                      </FormControl>
                      <FormLabel>{t('isFeatured')}</FormLabel>
                    </FormItem>
                  )}
                />
                {isFeatured && banner && (
                  <Image
                    src={banner}
                    alt="Banner Image"
                    className="w-full object-cover object-center rounded-sm"
                    width={1920}
                    height={680}
                  />
                )}
                {isFeatured && !banner && (
                  <UploadButton
                    endpoint={"imageUploader"}
                    onClientUploadComplete={(res: { url: string }[]) => {
                      form.setValue("banner", res[0].url);
                    }}
                    onUploadError={(error: Error) => {
                      toast({
                        variant: "destructive",
                        description: `ERROR! ${error.message}`,
                      });
                    }}
                  />
                )}
              </CardContent>
            </Card>
          </div>
          <div>
            <FormField
              control={form.control}
              name="description"
              render={({
                field,
              }: {
                field: ControllerRenderProps<
                  z.infer<typeof insertProductSchema>,
                  "description"
                >;
              }) => (
                <FormItem className="w-full">
                  <FormLabel>{t('description')}</FormLabel>
                  <FormControl>
                    <ProductDescriptionEditor
                      value={field.value ?? ""}
                      onChange={field.onChange}
                      onBlur={field.onBlur}
                      placeholder={t('placeholderDescription')}
                      disabled={form.formState.isSubmitting}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
          </div>
          <Card>
            <CardContent className="pt-5">
              <ProductAddonsEditor
                control={form.control}
                register={form.register}
                errors={form.formState.errors}
                watchAddons={addons as never}
                saved={product?.addons}
                disabled={form.formState.isSubmitting}
              />
            </CardContent>
          </Card>
          <div>
            <Button
              type="submit"
              size="lg"
              disabled={form.formState.isSubmitting}
              className="w-full button col-span-2"
            >
              {form.formState.isSubmitting
                ? t('buttonSubmitting')
                : type === "Create"
                  ? t('buttonCreate')
                  : t('buttonUpdate')}
            </Button>
          </div>
        </div>
      </form>
    </Form>
  );
};
export default ProductForm;
