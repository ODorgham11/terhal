import {
  normalizeSearch,
  type CustomerDetail,
  type ListCustomerTrips,
  type ListCustomers,
} from "@terhal/contracts";
import type { Prisma } from "../../../../generated/prisma/client";
import { prisma } from "../../../platform/db/prisma";
import { AppError } from "../../../platform/errors/app-error";
import { customerTripTotals, customerTrips } from "../../trips/index";

// Customers as staff and admins see them: a read-only view. Customers own their details (identity), and admins suspend
// them there. Their trips come from the trips module.

const customerNotFound = () =>
  new AppError({ code: "NOT_FOUND", status: 404, detail: "There's no customer with this id." });

// What the summary shows, and nothing else (not the password hash).
const summarySelect = {
  id: true,
  firstName: true,
  lastName: true,
  phone: true,
  secondPhone: true,
  email: true,
  status: true,
  locale: true,
  verifiedAt: true,
  emailVerifiedAt: true,
  phoneVerifiedAt: true,
  createdAt: true,
} satisfies Prisma.CustomerSelect;

const toSummary = (customer: Prisma.CustomerGetPayload<{ select: typeof summarySelect }>) => ({
  id: customer.id,
  firstName: customer.firstName,
  lastName: customer.lastName,
  phone: customer.phone,
  secondPhone: customer.secondPhone,
  email: customer.email,
  status: customer.status,
  locale: customer.locale,
  emailVerified: customer.emailVerifiedAt !== null,
  phoneVerified: customer.phoneVerifiedAt !== null,
  verifiedAt: customer.verifiedAt?.toISOString() ?? null,
  emailVerifiedAt: customer.emailVerifiedAt?.toISOString() ?? null,
  phoneVerifiedAt: customer.phoneVerifiedAt?.toISOString() ?? null,
  createdAt: customer.createdAt.toISOString(),
});

// One page, newest first. Every word searched for has to appear in the customer's normalized name, phone or email (the
// search column, kept up to date by a trigger), so "الاسكندريه" finds what was written "الإسكندرية". One extra row says
// whether there's another page, without counting the whole table.
export const listCustomers = async ({ q, status, cursor, limit }: ListCustomers) => {
  const words = q ? normalizeSearch(q).split(" ").filter(Boolean) : [];
  const rows = await prisma.customer.findMany({
    where: { status, AND: words.map((word) => ({ search: { contains: word } })) },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: limit + 1,
    ...(cursor && { cursor: { id: cursor }, skip: 1 }),
    select: summarySelect,
  });

  const page = rows.slice(0, limit);
  const totals = await customerTripTotals(page.map((row) => row.id));
  const data = page.map((row) => ({ ...toSummary(row), ...totals(row.id) }));
  return { data, nextCursor: rows.length > limit ? (data.at(-1)?.id ?? null) : null };
};

// With their trip counts and what their completed trips came to, as on the list.
export const getCustomer = async (customerId: string): Promise<CustomerDetail> => {
  const [customer, totals] = await Promise.all([
    prisma.customer.findUnique({ where: { id: customerId }, select: summarySelect }),
    customerTripTotals([customerId]),
  ]);
  if (!customer) throw customerNotFound();
  return { ...toSummary(customer), ...totals(customerId) };
};

// The trips they booked (staff booking on their behalf included), latest pickup first, a page at a time.
export const listCustomerTrips = async (
  customerId: string,
  { status, cursor, limit }: ListCustomerTrips,
) => {
  const [customer, trips] = await Promise.all([
    prisma.customer.findUnique({ where: { id: customerId }, select: { id: true } }),
    customerTrips(customerId, { status, cursor, limit }),
  ]);
  if (!customer) throw customerNotFound();
  return trips;
};
