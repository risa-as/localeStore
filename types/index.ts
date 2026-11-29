import { z } from "zod";
import {
  insertProductSchema,
  insertCartSchema,
  cartItemSchema,
  shippingAddressSchema,
  insertOrderItemSchema,
  insertOrderSchema,
  paymentResultSchema,
  insertReviewSchema,
  insertCategorySchema,
} from "@/lib/validators";

/** إضافة كما تصل للواجهة — للزبون: id/name/description/price فقط؛ للإدارة: مع الكلفة والمخزون والمتبقي. */
export type ProductAddonView = {
  id: string;
  name: string;
  description: string;
  price: string;
  costPrice?: string;
  stock?: number;
  isActive?: boolean;
  remaining?: number;
};

export type Product = Omit<z.infer<typeof insertProductSchema>, "addons"> & {
  addons?: ProductAddonView[];
  id: string;
  rating: string;
  numReviews: number;
  createdAt: Date;
};

export type Cart = z.infer<typeof insertCartSchema>;
export type CartItem = z.infer<typeof cartItemSchema>;
export type ShippingAddress = z.infer<typeof shippingAddressSchema>;
export type OrderItem = z.infer<typeof insertOrderItemSchema>;
export type Order = z.infer<typeof insertOrderSchema> & {
  id: string;
  createdAt: Date;
  status: string;
  totalPrice: string;
  orderitems: OrderItem[];
};
export type PaymentResult = z.infer<typeof paymentResultSchema>;
export type Review = z.infer<typeof insertReviewSchema> & {
  id: string;
  createdAt: Date;
  user?: { name: string };
};

export type Category = z.infer<typeof insertCategorySchema> & {
  id: string;
  createdAt: Date;
};
