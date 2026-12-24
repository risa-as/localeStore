import { z } from "zod";
import { formatNumberWithDecimal, convertArabicToEnglishNumbers } from "./utils";
import { MAX_RELATED_PRODUCTS, PAYMENT_METHODS } from "./constants";

const currency = z
  .string()
  .refine(
    (value) => /^\d+(\.\d{2})?$/.test(formatNumberWithDecimal(Number(value))),
    "Price must have exactly two decimal places"
  );

// Schema for inserting products
// إضافة اختيارية للمنتج (تُحرَّر داخل نموذج المنتج). id موجود للإضافات المحفوظة.
export const productAddonSchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string().trim().min(2, "اسم الإضافة حرفان على الأقل").max(80),
  description: z.string().trim().max(300).optional().default(""),
  price: currency,
  costPrice: currency,
  stock: z.coerce.number().int().min(0, "المخزون لا يكون سالباً"),
  isActive: z.boolean().optional().default(true),
});
export const MAX_PRODUCT_ADDONS = 12;

export const insertProductSchema = z.object({
  relatedProductIds: z.array(z.string().uuid()).max(MAX_RELATED_PRODUCTS).optional().default([]),
  name: z.string().min(3, "Name must be at least 3 characters"),
  slug: z.string().min(3, "Slug must be at least 3 characters"),
  categories: z.array(z.string()).min(1, "يجب اختيار فئة واحدة على الأقل"),
  colors: z.array(z.string()).optional().default([]),
  description: z.string().min(3, "Description must be at least 3 characters"),
  stock: z.coerce.number(),
  images: z.array(z.string()).min(1, "Product must have at least one image"),
  isFeatured: z.boolean(),
  banner: z.string().nullable(),
  price: currency,
  shippingPrice: currency,
  costPrice: currency,
  offers: z.string().optional(),
  addons: z.array(productAddonSchema).max(MAX_PRODUCT_ADDONS).optional().default([]),
});

// Custom schema for Iraqi phone number
const iqPhoneSchema = z.string()
  .transform((val) => convertArabicToEnglishNumbers(val)) // Convert Arabic numerals first
  .transform((val) => val.replace(/\s+/g, "")) // Remove all spaces
  .transform((val) => {
    if (val.startsWith("+964")) return "0" + val.slice(4);
    if (val.startsWith("964")) return "0" + val.slice(3);
    return val;
  })
  .refine((val) => /^(077|078|079|075)\d{8}$/.test(val), {
    message: "Phone number must start with 077, 078, 079, or 075 and have 11 digits",
  });

// Schema for updating products
export const updateProductSchema = insertProductSchema.extend({
  id: z.string().min(1, "Id is required"),
});

// Schema for inserting product batches (دفعات)
export const insertBatchSchema = z.object({
  productId: z.string().uuid("Product is required"),
  batchNumber: z.string().optional().nullable(),
  quantity: z.coerce.number().int().positive("Quantity must be a positive number"),
  costPrice: currency,
  notes: z.string().optional().nullable(),
});

// Schema for updating a product batch
export const updateBatchSchema = insertBatchSchema.extend({
  id: z.string().min(1, "Id is required"),
});

// Schema for inserting categories
export const insertCategorySchema = z.object({
  name: z.string().min(3, "Name must be at least 3 characters"),
  slug: z.string().min(3, "Slug must be at least 3 characters"),
});

// Schema for signing users in
export const signInFormSchema = z.object({
  email: z.string().email("Invalid email address"),
  password: z.string().min(6, "Password must be at least 6 characters"),
});

// Schema for signing up a user
export const signUpFormSchema = z
  .object({
    name: z.string().min(3, "Name must be at least 3 characters"),
    email: z.string().email("Invalid email address"),
    password: z.string().min(6, "Password must be at least 6 characters"),
    confirmPassword: z
      .string()
      .min(6, "Confirm password must be at least 6 characters"),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: "Passwords don't match",
    path: ["confirmPassword"],
  });

// Cart Schemas
export const cartItemSchema = z.object({
  offers: z.string().nullable().optional(),
  productId: z.string().min(1, "Product is required"),
  name: z.string().min(1, "Name is required"),
  slug: z.string().min(1, "Slug is required"),
  qty: z.number().int().positive("Quantity must be a positive number"),
  image: z.string().min(1, "Image is required"),
  shippingPrice: currency,
  price: currency,
  costPrice: currency,
});

export const insertCartSchema = z.object({
  items: z.array(cartItemSchema),
  itemsPrice: currency,
  totalPrice: currency,
  shippingPrice: currency,
  sessionCartId: z.string().min(1, "Session cart id is required"),
  userId: z.string().optional().nullable(),
});

// Schema for the shipping address
export const shippingAddressSchema = z.object({
  fullName: z.string().min(3, "Name must be at least 3 characters"),
  streetAddress: z.string().min(3, "Address must be at least 3 characters"),
  city: z.string().min(3, "City must be at least 3 characters"),
  postalCode: z.string().min(3, "Postal code must be at least 3 characters"),
  country: z.string().min(3, "Country must be at least 3 characters"),
  lat: z.number().optional(),
  lng: z.number().optional(),
});

// Schema for payment method
export const paymentMethodSchema = z
  .object({
    type: z.string().min(1, "Payment method is required"),
  })
  .refine((data) => PAYMENT_METHODS.includes(data.type), {
    path: ["type"],
    message: "Invalid payment method",
  });

// Schema for inserting order
export const insertOrderSchema = z.object({
  fullName: z.string().min(3, "Name must be at least 3 characters"),
  phoneNumber: iqPhoneSchema,
  governorate: z.string().min(3, "Governorate must be at least 3 characters"),
  address: z.string().min(3, "Address must be at least 3 characters"),
  quantity: z.preprocess((val) => convertArabicToEnglishNumbers(String(val)), z.coerce.number().int().positive("Quantity must be a positive number")),
  selectedColor: z.string().optional().nullable(),
});

// Schema for updating an order
export const updateOrderSchema = insertOrderSchema.extend({
  // صفر عندما يكون كل الطلب «إضافات فقط».
  quantity: z.coerce.number().int().nonnegative(),
  id: z.string().min(1, "ID is required"),
  status: z.string().min(1, "Status is required"),
  totalPrice: currency,
  shippingPrice: currency,
  notes: z.string().optional().nullable(),
  actualShippingCost: currency,
  deliveryTrackingId: z.string().optional().nullable(),
  orderItems: z
    .array(z.object({ productId: z.string(), qty: z.number().int().nonnegative(),
      /** يلزم عند إعادة منتج ذي ألوان كان «إضافات فقط». */
      selectedColor: z.string().nullish() }))
    .optional(),
  /** تعديل إضافات محفوظة في الطلب (صفر = حذف). */
  addonUpdates: z.array(z.object({ id: z.string().uuid(), qty: z.number().int().min(0).max(99) })).optional(),
  /** إضافات جديدة تُلحق بمنتج في الطلب. */
  addonAdds: z.array(z.object({
    productId: z.string().uuid(), addonId: z.string().uuid(), qty: z.number().int().min(1).max(99),
  })).optional(),
  addedOrderItems: z.array(z.object({
    productId: z.string().uuid().transform(id => id.toLowerCase()),
    qty: z.number().int().nonnegative().max(2147483647),
    selectedColor: z.string().nullable().optional(),
  })).optional(),
  recalculateTotal: z.boolean().optional(),
  removedProductIds: z.array(z.string()).optional(),
});

// Schema for inserting an order item
export const insertOrderItemSchema = z.object({
  productId: z.string(),
  slug: z.string(),
  image: z.string(),
  name: z.string(),
  price: currency,
  qty: z.number(),
  selectedColor: z.string().optional().nullable(),
});

// Schema for the PayPal paymentResult
export const paymentResultSchema = z.object({
  id: z.string(),
  status: z.string(),
  email_address: z.string(),
  pricePaid: z.string(),
});

// Schema for updating the user profile
export const updateProfileSchema = z.object({
  name: z.string().min(3, "Name must be at leaast 3 characters"),
  email: z.string().min(3, "Email must be at leaast 3 characters"),
});

// Schema to update users
export const updateUserSchema = updateProfileSchema.extend({
  id: z.string().min(1, "ID is required"),
  role: z.enum(["admin", "employee", "user", "disabled"]),
});

// Schema to insert reviews
export const insertReviewSchema = z.object({
  title: z.string().min(3, "Title must be at least 3 characters"),
  description: z.string().min(3, "Description must be at least 3 characters"),
  productId: z.string().min(1, "Product is required"),
  userId: z.string().min(1, "User is required"),
  rating: z.coerce
    .number()
    .int()
    .min(1, "Rating must be at least 1")
    .max(5, "Rating must be at most 5"),
});
