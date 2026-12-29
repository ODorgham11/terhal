"use client";

import { useQuery } from "@tanstack/react-query";
import type { TripDetail } from "@terhal/contracts";
import { call, staffApi } from "@/lib/api";
import { sumAmounts } from "@/lib/money";

type Line = { type: string; amount: string };

export const isDriverFee = (expense: Line) => expense.type === "DRIVER_FEE";

const hasFee = (expenses: Line[]) =>
  Number(sumAmounts(...expenses.filter(isDriverFee).map((expense) => expense.amount))) > 0;

// Whether completing the trip would leave its driver without a fee: its report has none, and for a trip in a run, no
// other trip of the run has one either (each trip keeps its own fee, but the outing's may be entered on just one).
// `checking` while the run's report loads, `unknown` when it couldn't be loaded: staff are told, rather than left to think
// there is a fee. Office trips are left out: what their driver earns is the office's business.
export function useMissingFee(trip: TripDetail) {
  const none =
    trip.status === "AWAITING_REPORT" &&
    trip.driver !== null &&
    trip.office === null &&
    trip.report !== null &&
    !hasFee(trip.report.expenses);
  const run = useQuery({
    queryKey: ["staff", "trip", trip.id, "run-report"],
    queryFn: () => call(staffApi.trips[":id"]["run-report"].$get({ param: { id: trip.id } })),
    enabled: none && trip.run !== null,
  });
  const settled = {
    missing: false,
    checking: false,
    unknown: false,
    retrying: run.isFetching,
    retry: () => void run.refetch(),
  };
  if (!none) return settled;
  if (!trip.run) return { ...settled, missing: true };
  if (run.isError) return { ...settled, unknown: true };
  return {
    ...settled,
    missing: run.data !== undefined && !run.data.trips.some((part) => hasFee(part.expenses)),
    checking: run.isPending,
  };
}
