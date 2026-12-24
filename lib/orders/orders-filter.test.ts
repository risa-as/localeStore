import { prisma } from "@/db/prisma";
import { getOrdersSummaryStats } from "@/lib/actions/order.actions";

jest.mock("@/db/prisma", () => ({ prisma: { order: { aggregate: jest.fn(async () => ({ _count: { _all: 0 }, _sum: {} })) } } }));
jest.mock("@/auth", () => ({ auth: jest.fn() }));
jest.mock("@/lib/authorization", () => ({ requireAdministrator: jest.fn(), requireStaff: jest.fn() }));
jest.mock("@/lib/orders/internal-operations", () => ({}));
jest.mock("@/lib/orders/message-outbox", () => ({}));
jest.mock("@/lib/actions/facebook.actions", () => ({}));
jest.mock("@/lib/actions/cart.actions", () => ({}));
jest.mock("@/lib/actions/expense.actions", () => ({}));
jest.mock("@/lib/delivery", () => ({}));
jest.mock("@/lib/whatsapp", () => ({}));
jest.mock("@/lib/fefo-cogs", () => ({ buildFefoContexts: jest.fn(async () => new Map()), saleKey: jest.fn() }));
jest.mock("@/lib/utils", () => ({
  convertArabicToEnglishNumbers: (value: string) => value,
  formatNumberWithDecimal: (value: number) => value.toFixed(2),
}));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("next/server", () => ({ after: jest.fn() }));
jest.mock("./status-service", () => ({}));

const ID = "7c0ae9e9-1cf0-4444-8da2-472331ba2d6e";
const whereFor = async (query: string, status?: string) => {
  await getOrdersSummaryStats({ query, status });
  return (prisma.order.aggregate as unknown as jest.Mock).mock.lastCall![0].where;
};

it("opens exactly one order by its id, archived or not, never a wholesale sale", async () => {
  expect(await whereFor(ID, "all")).toEqual({ id: ID, wholesale: null });
  expect(await whereFor(ID, "pending")).toEqual({ id: ID, wholesale: null, status: "pending" });
});

it("still searches text by name and phone", async () => {
  const where = await whereFor("زبون", "completed");
  expect(where).toMatchObject({ status: "completed", isArchived: false, wholesale: null });
  expect(where.OR[0]).toEqual({ fullName: { contains: "زبون", mode: "insensitive" } });
});
