"use server";

import { z } from "zod";
import { prisma } from "@/db/prisma";
import { requireAdministrator } from "@/lib/authorization";
import { REVENUE_STATUSES } from "@/lib/constants/order-statuses";
import { buildFefoContexts, saleKey } from "@/lib/fefo-cogs";
import { graphGet } from "@/lib/meta/graph";
import { getAllAdAccounts, REAL_ORDER_STATUSES } from "@/lib/meta/insights";
import { insightsPeriodRange } from "@/lib/meta/insights-period";
import { extendActive, fetchRunWindows, inWindows, type Window } from "@/lib/meta/run-windows";
import { itemMoney, type ProfitOrder, type ProfitStatus } from "@/lib/orders/profit-breakdown";

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/**
 * طلبات منتج في الفترة مع مكوّنات ربح كل طلب. المكتملة بنفس شروط وكلفة
 * getOrderProfitStats، فمجموعها يساوي صف المنتج في الجدول.
 */
export async function getProductProfitOrders(input: {
  productId: string;
  since: string;
  until: string;
  wholesale: boolean;
}): Promise<ProfitOrder[]> {
  await requireAdministrator();
  const { productId, since, until, wholesale } = z
    .object({ productId: z.string().uuid(), since: day, until: day, wholesale: z.boolean() })
    .parse(input);
  const { from, to } = insightsPeriodRange({ since, until });
  const [orders, fefo] = await Promise.all([
    prisma.order.findMany({
      where: {
        createdAt: { gte: from!, lt: to },
        orderitems: { some: { productId } },
        wholesale: wholesale ? { isNot: null } : { is: null },
        OR: [
          { status: { in: REVENUE_STATUSES } },
          { status: { in: [...REAL_ORDER_STATUSES] }, isArchived: false },
        ],
      },
      orderBy: { createdAt: "desc" },
      select: {
        id: true, createdAt: true, status: true, fullName: true, governorate: true, totalPrice: true, actualShippingCost: true,
        orderitems: {
          select: {
            productId: true, qty: true, price: true, lineTotal: true, costPrice: true, costTotal: true,
            addons: { select: { name: true, qty: true, price: true, costPrice: true } },
          },
        },
      },
    }),
    buildFefoContexts([productId]),
  ]);
  const ctx = fefo.get(productId);
  return orders.map((o) => {
    const item = o.orderitems.find((i) => i.productId === productId)!;
    const fefoCost =
      item.costTotal === null && ctx && o.createdAt >= ctx.fefoStart ? ctx.saleCost.get(saleKey(o.id, productId)) : undefined;
    return {
      id: o.id,
      t: o.createdAt.getTime(),
      customer: o.fullName,
      governorate: o.governorate,
      status: (REVENUE_STATUSES as readonly string[]).includes(o.status) ? "completed" : (o.status as ProfitStatus),
      qty: item.qty,
      ...itemMoney(o, o.orderitems, item),
      goodsCost: fefoCost ?? Number(item.costTotal ?? Number(item.costPrice) * item.qty),
      addons: item.addons.map((a) => ({ name: a.name, qty: a.qty, price: Number(a.price), cost: Number(a.costPrice) })),
    };
  });
}

export type OrderCampaignLinks = {
  /** لكل طلب: الحملات التي كانت تصرف لحظة وصوله (الطلب خارج الحملات غير موجود). */
  links: Record<string, string[]>;
  /** حملات تعذّر جلب أوقات تشغيلها من Meta — ربحها غير معروف. */
  failed: string[];
};

/** أي حملة كانت تعمل فعلاً (ساعات صرفها) لحظة وصول كل طلب — نفس منطق بطاقات الأداء. */
export async function getOrderCampaignLinks(input: {
  campaignIds: string[];
  since: string;
  until: string;
  orders: { id: string; t: number }[];
}): Promise<OrderCampaignLinks> {
  await requireAdministrator();
  const { since, until, orders, campaignIds } = z
    .object({
      since: day, until: day,
      campaignIds: z.array(z.string().regex(/^\d+$/)).max(100),
      orders: z.array(z.object({ id: z.string(), t: z.number() })).max(20000),
    })
    .parse(input);
  const ids = [...new Set(campaignIds)];
  const conn = await prisma.metaConnection.findUnique({ where: { id: "default" } });
  const token = conn?.userAccessToken;
  if (!token) return { links: {}, failed: ids };

  const tzByAccount = new Map((await getAllAdAccounts(token).catch(() => [])).map((a) => [a.accountId, a.tzOffset]));
  const withRetry = <T,>(f: () => Promise<T>) =>
    f().catch(async () => {
      await new Promise((r) => setTimeout(r, 1500));
      return f();
    });
  const failed: string[] = [];
  const windows = new Map<string, Window[]>();
  await Promise.all(
    ids.map(async (id) => {
      try {
        const camp = await withRetry(() =>
          graphGet<{ account_id?: string; effective_status?: string }>(id, token, { fields: "account_id,effective_status" }),
        );
        const tz = tzByAccount.get(camp.account_id ?? "") ?? 3;
        const ws = (await withRetry(() => fetchRunWindows(id, token, { since, until }, tz))).get(id) ?? [];
        windows.set(id, camp.effective_status === "ACTIVE" ? extendActive(ws, Date.now()) : ws);
      } catch {
        failed.push(id); // غير حاجز — تظهر الحملة بلا ربح
      }
    }),
  );
  const links: Record<string, string[]> = {};
  for (const o of orders) {
    const hits = ids.filter((id) => inWindows(o.t, windows.get(id) ?? []));
    if (hits.length) links[o.id] = hits;
  }
  return { links, failed };
}
