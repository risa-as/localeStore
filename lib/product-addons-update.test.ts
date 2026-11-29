import { prisma } from "@/db/prisma";
import { updateProduct } from "@/lib/actions/product.actions";

const tx = {
  product: { update: jest.fn() },
  productAddon: { findMany: jest.fn().mockResolvedValue([{ id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" }]), deleteMany: jest.fn(), update: jest.fn(), create: jest.fn() },
};
jest.mock("@/db/prisma", () => ({ prisma: {
  product: { findFirst: jest.fn().mockResolvedValue({ id: "p" }) },
  $transaction: jest.fn(async (cb: (t: unknown) => unknown) => cb(tx)),
} }));
jest.mock("@/lib/authorization", () => ({ requireStaff: jest.fn(), requireAdministrator: jest.fn() }));
jest.mock("@/lib/utils", () => ({
  convertArabicToEnglishNumbers: (value: string) => value,
  formatNumberWithDecimal: (value: number) => value.toFixed(2),
  convertToPlainObject: <T,>(v: T) => v,
  formatError: (e: Error) => ({ formError: e.message }),
}));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn(), revalidateTag: jest.fn(), unstable_cache: (f: unknown) => f }));

const base = {
  id: "11111111-1111-4111-8111-111111111111", name: "منتج تجربة", slug: "test-product", categories: ["عام"], colors: [],
  description: "وصف المنتج", stock: 5, images: ["/a.jpg"], isFeatured: false, banner: null,
  price: "20", shippingPrice: "5", costPrice: "8", relatedProductIds: [],
};

beforeEach(() => jest.clearAllMocks());

it("keeps saved add-ons when the update carries no addons key", async () => {
  const r = await updateProduct(base as never);
  expect(r.success).toBe(true);
  expect(tx.product.update).toHaveBeenCalled();
  expect(tx.productAddon.findMany).not.toHaveBeenCalled();
  expect(tx.productAddon.deleteMany).not.toHaveBeenCalled();
  expect(prisma.$transaction).toHaveBeenCalled();
});

it("syncs (and removes missing) add-ons when the form sends the list", async () => {
  const r = await updateProduct({ ...base, addons: [] } as never);
  expect(r.success).toBe(true);
  expect(tx.productAddon.deleteMany).toHaveBeenCalledWith({ where: { id: { in: ["aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"] } } });
});
