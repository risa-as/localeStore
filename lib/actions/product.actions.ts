"use server";
import { requireAdministrator, requireStaff } from "@/lib/authorization";
import { prisma } from "@/db/prisma";
import { getAddonRemaining, syncProductAddons } from "@/lib/addons";
import { convertToPlainObject, formatError } from "../utils";
import { LATEST_PRODUCTS_LIMIT, PAGE_SIZE } from "../constants";
import { revalidatePath, revalidateTag, unstable_cache } from "next/cache";
import { insertProductSchema, updateProductSchema } from "../validators";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { EXCLUDE_INTERNAL_PRODUCTS } from "../constants/internal-products";

// Get latest products
export const getLatestProducts = unstable_cache(
  async () => {
    const data = await prisma.product.findMany({
      // بند «غير مصنّف» المحاسبي أحدث المنتجات إنشاءً — بلا استبعاده يتصدّر
      // الصفحة الرئيسية للزبائن بسعر صفر.
      where: EXCLUDE_INTERNAL_PRODUCTS,
      take: LATEST_PRODUCTS_LIMIT,
      orderBy: { createdAt: "desc" },
    });
    return convertToPlainObject(data) as any;
  },
  ["latest-products"],
  { revalidate: 3600, tags: ["products"] }
);

// Get single product by it's slug
export const getProductBySlug = unstable_cache(
  async (slug: string) => {
    const data = await prisma.product.findFirst({
      where: { slug, isArchived: false },
      // للزبون: الإضافات المفعّلة فقط وبلا الكلفة أو المخزون.
      include: {
        addons: {
          where: { isActive: true },
          orderBy: { sortOrder: "asc" },
          select: { id: true, name: true, description: true, price: true },
        },
      },
    });
    return convertToPlainObject(data) as any;
  },
  ["product-by-slug"],
  { revalidate: 3600, tags: ["products"] }
);

// Get single product by it's ID
export async function getProductById(productId: string) {
  const data = await prisma.product.findFirst({
    where: { id: productId },
    include: { addons: { orderBy: { sortOrder: "asc" } } },
  });
  // المتبقي لكل إضافة — يُعرض في نموذج التعديل مع إشارة «نفدت».
  const remaining = await getAddonRemaining(data?.addons ?? []);
  return convertToPlainObject(
    data && { ...data, addons: data.addons.map((a) => ({ ...a, remaining: remaining.get(a.id) ?? a.stock })) },
  ) as any;
}

export async function getRelatedProductOptions() {
  await requireStaff();
  return prisma.product.findMany({ where: EXCLUDE_INTERNAL_PRODUCTS, select: { id: true, name: true }, orderBy: { name: "asc" } });
}

// Get all products
export async function getAllProducts({
  query,
  limit = PAGE_SIZE,
  page,
  category,
  price,
  rating,
  sort,
}: {
  query: string;
  limit?: number;
  page: number;
  category?: string;
  price?: string;
  rating?: string;
  sort?: string;
}) {
  // Query filter
  const queryFilter: Prisma.ProductWhereInput =
    query && query !== "all"
      ? {
        name: {
          contains: query,
          mode: "insensitive",
        } as Prisma.StringFilter,
      }
      : {};

  // Category filter
  const categoryFilter =
    category && category !== "all"
      ? { categories: { has: category } }
      : {};

  // Price filter
  const priceFilter: Prisma.ProductWhereInput =
    price && price !== "all"
      ? {
        price: {
          gte: Number(price.split("-")[0]),
          lte: Number(price.split("-")[1]),
        },
      }
      : {};

  // Rating filter
  const ratingFilter =
    rating && rating !== "all"
      ? {
        rating: {
          gte: Number(rating),
        },
      }
      : {};

  // نفس الشرط للصفوف والعدّ — كان العدّ يتجاهل الفلاتر فتخرج ترقيمة صفحات خاطئة.
  const where: Prisma.ProductWhereInput = {
    ...EXCLUDE_INTERNAL_PRODUCTS,
    ...queryFilter,
    ...categoryFilter,
    ...priceFilter,
    ...ratingFilter,
  };

  const data = await prisma.product.findMany({
    where,
    orderBy:
      sort === "lowest"
        ? { price: "asc" }
        : sort === "highest"
          ? { price: "desc" }
          : sort === "rating"
            ? { rating: "desc" }
            : { createdAt: "desc" },
    skip: (page - 1) * limit,
    take: limit,
  });

  const dataCount = await prisma.product.count({ where });

  return {
    data: convertToPlainObject(data) as any,
    totalPages: Math.ceil(dataCount / limit),
  };
}

// Delete a product
export async function deleteProduct(id: string) {
  await requireAdministrator();
  try {
    const productExists = await prisma.product.findFirst({
      where: { id },
    });

    if (!productExists) throw new Error("Product not found");

    await prisma.product.update({ where: { id }, data: { isArchived: true, isFeatured: false } });

    revalidatePath("/admin/products");
    revalidateTag("products", {});

    return {
      success: true,
      message: "تمت أرشفة المنتج مع حفظ سجل الطلبات والتكاليف",
    };
  } catch (error) {
    const { formError } = formatError(error);
    return { success: false, message: formError };
  }
}

// Create a product
export async function createProduct(data: z.infer<typeof insertProductSchema>) {
  await requireStaff();
  try {
    const { addons, ...product } = insertProductSchema.parse(data);

    // Create the product AND its opening batch in one transaction, so the
    // quantity entered here shows up on /admin/batches and feeds the FEFO cost
    // engine. Without the batch the product is invisible to the batches page and
    // its sales silently fall back to the frozen snapshot cost.
    //
    // The batch quantity is the raw stock (not `stock − sold`): a brand-new
    // product has no sales yet, so the two are equal. This keeps the invariant
    // `Product.stock == SUM(batch.quantity)` true from creation onwards.
    await prisma.$transaction(async (tx) => {
      const created = await tx.product.create({ data: product });
      await syncProductAddons(tx, created.id, addons);

      if (created.stock > 0) {
        await tx.productBatch.create({
          data: {
            productId: created.id,
            batchNumber: "1",
            quantity: created.stock,
            costPrice: created.costPrice,
            notes: "دفعة افتتاحية أُنشئت تلقائياً عند إضافة المنتج",
          },
        });
      }
    });

    revalidatePath("/admin/products");
    revalidatePath("/admin/batches");
    revalidatePath("/admin/profit");
    revalidateTag("products", {});

    return {
      success: true,
      message: "Product created successfully",
    };
  } catch (error) {
    console.error("CREATE PRODUCT ERROR:", error);
    const { formError } = formatError(error);
    return { success: false, message: formError };
  }
}

// Update a product
export async function updateProduct(data: z.infer<typeof updateProductSchema>) {
  await requireStaff();
  try {
    const product = updateProductSchema.parse(data);
    // مزامنة الإضافات فقط إن أرسلها المستدعي — غيابها لا يعني «احذف كل الإضافات».
    const syncAddons = Array.isArray((data as { addons?: unknown }).addons);
    const productExists = await prisma.product.findFirst({
      where: { id: product.id },
    });

    if (!productExists) throw new Error("Product not found");

    // Batches own the stock number. Editing `stock` directly here would break the
    // invariant `Product.stock == SUM(batch.quantity)` and silently desync the
    // products page from the batches page — which is exactly the drift this fix
    // removes. So we drop the incoming `stock` and keep the stored value;
    // inventory changes go through /admin/batches (add / edit / delete a batch),
    // which updates both sides atomically.
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { stock: _ignoredStock, addons, ...productWithoutStock } = product;

    await prisma.$transaction(async (tx) => {
      await tx.product.update({
        where: { id: product.id },
        data: productWithoutStock,
      });
      if (syncAddons) await syncProductAddons(tx, product.id, addons);
    });

    revalidatePath("/admin/products");
    revalidatePath("/admin/batches");
    revalidateTag("products", {});

    return {
      success: true,
      message: "Product updated successfully",
    };
  } catch (error) {
    const { formError } = formatError(error);
    return { success: false, message: formError };
  }
}

// Get all categories with counts (from product categories arrays)
export async function getAllCategories() {
  const data = await prisma.$queryRaw<{ category: string; _count: number }[]>`
    SELECT category_name AS category, COUNT(*)::int AS "_count"
    FROM "Product", unnest(categories) AS category_name
    GROUP BY category_name
    ORDER BY COUNT(*) DESC
  `;
  return data;
}

// Get featured products
export const getFeaturedProducts = unstable_cache(
  async () => {
    const data = await prisma.product.findMany({
      where: { isFeatured: true, ...EXCLUDE_INTERNAL_PRODUCTS },
      orderBy: { createdAt: "desc" },
      take: 4,
    });
    return convertToPlainObject(data) as any;
  },
  ["featured-products"],
  { revalidate: 1800, tags: ["products"] }
);
