"use client";

import { useTranslations } from "next-intl";
import type { Trip } from "@terhal/contracts";
import { sumAmounts } from "@/lib/money";
import { useTripDates } from "./format";

// What the trip charges (its price plus extras), or where it stands while there isn't a price yet.
export function TripPrice({ trip }: { trip: Trip }) {
  const t = useTranslations("staff.trips.price");
  const { price } = useTripDates();

  if (trip.totalPrice === null) {
    return <span className="text-xs font-medium text-accent">{t("needsPrice")}</span>;
  }
  return (
    <span className="flex flex-col">
      <span className="text-[0.8125rem] font-medium text-foreground tabular-nums">
        {price(sumAmounts(trip.totalPrice, trip.extras.total))}
      </span>
      {trip.priceState === "PROPOSED" && trip.status !== "CANCELLED" && (
        <span className="text-xs text-muted">{t("proposed")}</span>
      )}
    </span>
  );
}
