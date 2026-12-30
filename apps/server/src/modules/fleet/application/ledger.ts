import {
  auditActions,
  tripEventActions,
  type DriverSummary,
  type DriverTransaction,
  type ListDriverTransactions,
  type RecordDriverTransaction,
} from "@terhal/contracts";
import { Prisma } from "../../../../generated/prisma/client";
import { prisma } from "../../../platform/db/prisma";
import { cairoMonthOf, monthBounds } from "../../analytics/index";
import { recordAudit } from "../../audit/index";
import { driverCompletedTrips } from "../../trips/index";
import { lockRow, notFound, pageArgs, toPage, type StaffActor } from "./shared";

// The driver's ledger (docs/decisions.md, "The driver ledger"). Rows are append-only and Driver.amountOwed is their
// running total, both kept by the database (the fleet migration's triggers): the app only ever inserts.

const transactionSelect = {
  id: true,
  type: true,
  amount: true,
  trip: { select: { id: true, code: true } },
  staff: { select: { id: true, firstName: true, lastName: true } },
  note: true,
  createdAt: true,
} as const satisfies Prisma.DriverTransactionSelect;

type TransactionRow = Prisma.DriverTransactionGetPayload<{ select: typeof transactionSelect }>;

const toTransaction = (row: TransactionRow): DriverTransaction => ({
  ...row,
  amount: row.amount.toFixed(2),
  createdAt: row.createdAt.toISOString(),
});

// Newest first.
export const listDriverTransactions = async (
  driverId: string,
  { limit, cursor }: ListDriverTransactions,
) => {
  const driver = await prisma.driver.findUnique({ where: { id: driverId }, select: { id: true } });
  if (!driver) throw notFound("driver");

  const rows = await prisma.driverTransaction.findMany({
    where: { driverId },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    ...pageArgs(limit, cursor),
    select: transactionSelect,
  });
  return toPage(rows, limit, toTransaction);
};

// A payout lowers what the company owes the driver by what was paid; an adjustment moves it by its signed amount.
// Archived drivers can still be paid what they're owed.
export const recordDriverTransaction = async (
  driverId: string,
  input: RecordDriverTransaction,
  actor: StaffActor,
) =>
  prisma.$transaction(async (tx) => {
    if (!(await lockRow(tx, "Driver", driverId))) throw notFound("driver");

    // A payout is stored negative; cash handed in and adjustments as given.
    const amount = input.type === "PAYOUT" ? `-${input.amount}` : input.amount;
    const transaction = await tx.driverTransaction.create({
      data: {
        driverId,
        type: input.type,
        amount,
        staffId: actor.staffId,
        note: input.note ?? null,
      },
      select: transactionSelect,
    });
    const { amountOwed } = await tx.driver.findUniqueOrThrow({
      where: { id: driverId },
      select: { amountOwed: true },
    });

    await recordAudit(
      {
        staffId: actor.staffId,
        ipAddress: actor.ipAddress,
        action: auditActions.DRIVER_TRANSACTION_RECORDED,
        entityType: "Driver",
        entityId: driverId,
        after: {
          transactionId: transaction.id,
          type: input.type,
          amount: transaction.amount.toFixed(2),
          note: transaction.note,
          amountOwed: amountOwed.toFixed(2),
        },
      },
      tx,
    );

    return { transaction: toTransaction(transaction), amountOwed: amountOwed.toFixed(2) };
  });

// --- Entries a trip writes (the trips module, when a trip is completed or reopened) ---

export interface TripLedgerEntry {
  type: "TRIP_FEE" | "EXPENSE_REIMBURSEMENT" | "CASH_COLLECTED" | "ADJUSTMENT";
  // Signed, two decimals (DriverTransaction_sign holds each type to its direction).
  amount: string;
  note?: string;
}

// Appends a trip's entries to its driver's ledger, in the caller's transaction; the database keeps amountOwed.
export const appendTripLedger = async (
  tx: Prisma.TransactionClient,
  {
    driverId,
    tripId,
    staffId,
    entries,
  }: { driverId: string; tripId: string; staffId: string | null; entries: TripLedgerEntry[] },
) => {
  if (entries.length === 0) return;
  await tx.driverTransaction.createMany({
    data: entries.map((entry) => ({
      driverId,
      tripId,
      staffId,
      type: entry.type,
      amount: entry.amount,
      note: entry.note ?? null,
    })),
  });
};

// What a trip has added to each driver's balance so far, net of any reversals. Only trips write entries that name a
// trip (staff payouts and adjustments never do), so this is exactly what the trip's completions left standing.
export const tripLedgerBalances = async (tx: Prisma.TransactionClient, tripId: string) => {
  const rows = await tx.driverTransaction.groupBy({
    by: ["driverId"],
    where: { tripId },
    orderBy: { driverId: "asc" },
    _sum: { amount: true },
  });
  return rows.map((row) => ({
    driverId: row.driverId,
    amount: row._sum.amount?.toFixed(2) ?? "0.00",
  }));
};

// The driver's ledger by kind, in all and between two times, counting each completed trip once: only what its latest
// completion wrote. A reopened trip's earlier entries stay in the ledger with an adjustment that cancels them, so the
// balance is right, but adding them up would count that trip's cash and fees twice.
const countedEntries = (driverId: string, start: Date, end: Date) => {
  const utc = (date: Date) =>
    Prisma.sql`(to_timestamp(${date.getTime()} / 1000.0) AT TIME ZONE 'UTC')`;
  return prisma.$queryRaw<{ type: DriverTransaction["type"]; amount: string; within: string }[]>`
    SELECT entry."type"::text AS "type",
      SUM(entry."amount")::text AS "amount",
      COALESCE(SUM(entry."amount") FILTER (
        WHERE entry."createdAt" >= ${utc(start)} AND entry."createdAt" < ${utc(end)}
      ), 0)::text AS "within"
    FROM "DriverTransaction" entry
    LEFT JOIN "Trip" trip ON trip."id" = entry."tripId"
    WHERE entry."driverId" = ${driverId}
      AND (entry."tripId" IS NULL OR (
        entry."type" <> 'ADJUSTMENT'
        AND trip."status" = 'COMPLETED'
        AND NOT EXISTS (
          SELECT 1 FROM "TripEvent" event
          WHERE event."tripId" = entry."tripId"
            AND event."action" = ${tripEventActions.REOPENED}
            AND event."createdAt" >= entry."createdAt"
        )
      ))
    GROUP BY entry."type"`;
};

// The ledger's totals by kind, and the driver's month so far: completed trips, kilometres and their fees.
export const getDriverSummary = async (
  driverId: string,
  now = new Date(),
): Promise<DriverSummary> => {
  const driver = await prisma.driver.findUnique({ where: { id: driverId }, select: { id: true } });
  if (!driver) throw notFound("driver");

  const { start, end } = monthBounds(cairoMonthOf(now));
  const [byType, month] = await Promise.all([
    countedEntries(driverId, start, end),
    driverCompletedTrips(driverId, start, end),
  ]);
  const sum = (...types: DriverTransaction["type"][]) =>
    byType
      .filter((row) => types.includes(row.type))
      .reduce((total, row) => total + Number(row.amount), 0);
  const fees = Number(byType.find((row) => row.type === "TRIP_FEE")?.within ?? 0);
  const money = (value: number) => (Object.is(value, -0) ? 0 : value).toFixed(2);

  return {
    totals: {
      cashCollected: money(-sum("CASH_COLLECTED")),
      earned: money(sum("TRIP_FEE", "EXPENSE_REIMBURSEMENT")),
      paidOut: money(-sum("PAYOUT")),
      handedIn: money(sum("CASH_HANDED_IN")),
      adjustments: money(sum("ADJUSTMENT")),
    },
    thisMonth: { ...month, fees: money(fees) },
  };
};
