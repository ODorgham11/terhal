"use client";

import { useLocale, useTranslations } from "next-intl";
import {
  IconAward,
  IconCalendar,
  IconCar,
  IconFlag,
  IconLuggage,
  IconMapPin,
  IconRoute,
  IconUsers,
} from "@tabler/icons-react";
import { cn } from "@/lib/cn";
import { SwapText } from "@/components/site/motion";
import { useSiteFormat } from "../format";
import type { BookingDraft } from "./draft";
import { usePlaceLabel } from "./places";
import { optionTotal, pickupInstant, useQuote } from "./quote";
import type { StepId } from "./steps";

type Row = {
  step: StepId;
  icon: typeof IconMapPin;
  label: string;
  value: string | null;
};

// "Your trip", beside the questions on a wide screen: every answer so far with a way back to change it, the question
// being asked now, and the total once a car is picked.
export function TripSummary({
  draft,
  current,
  reachable,
  goTo,
}: {
  draft: BookingDraft;
  current: StepId;
  reachable: (step: StepId) => boolean;
  goTo: (step: StepId) => void;
}) {
  const t = useTranslations("site.book.summary");
  const cars = useTranslations("site.cars");
  const locale = useLocale();
  const format = useSiteFormat();
  const label = usePlaceLabel();
  const quote = useQuote(draft);

  const option = quote.data?.options.find(
    (candidate) => candidate.class.id === draft.classId && candidate.car === draft.car,
  );
  const classOption = quote.data?.options.find((candidate) => candidate.class.id === draft.classId);
  const pickupAt = pickupInstant(draft.date, draft.time);
  const returnAt = pickupInstant(draft.returnDate, draft.returnTime);
  const bags = [
    draft.largeLuggage && t("large", { count: draft.largeLuggage }),
    draft.mediumLuggage && t("medium", { count: draft.mediumLuggage }),
    draft.smallLuggage && t("small", { count: draft.smallLuggage }),
  ].filter(Boolean);
  const total = option ? optionTotal(option, draft.withReturn === true) : null;

  const rows: Row[] = [
    {
      step: "pickup",
      icon: IconMapPin,
      label: t("pickup"),
      value: draft.pickup && label(draft.pickup),
    },
    {
      step: "dropoff",
      icon: IconFlag,
      label: t("dropoff"),
      value: draft.dropoff && label(draft.dropoff),
    },
    {
      step: "when",
      icon: IconCalendar,
      label: t("when"),
      value: pickupAt && format.when(pickupAt),
    },
    {
      step: "passengers",
      icon: IconUsers,
      label: t("passengers"),
      value: reachable("luggage") ? t("passengerCount", { count: draft.passengers }) : null,
    },
    {
      step: "luggage",
      icon: IconLuggage,
      label: t("luggage"),
      value: reachable("trip") ? (bags.length ? bags.join(" · ") : t("noLuggage")) : null,
    },
    {
      step: "trip",
      icon: IconRoute,
      label: t("trip"),
      value:
        draft.withReturn === null
          ? null
          : draft.withReturn && returnAt
            ? t("returnOn", { when: format.when(returnAt) })
            : draft.withReturn
              ? null
              : t("oneWay"),
    },
    {
      step: "class",
      icon: IconAward,
      label: t("class"),
      value: classOption
        ? locale === "ar"
          ? classOption.class.nameAr
          : classOption.class.nameEn
        : null,
    },
    { step: "car", icon: IconCar, label: t("car"), value: draft.car && cars(draft.car) },
  ];

  return (
    <aside aria-label={t("title")} className="flex flex-col">
      <h2 className="font-display text-2xl tracking-tight">{t("title")}</h2>
      <div className="mt-3 flex flex-col">
        {rows.map((row) => {
          const now = row.step === current;
          const Icon = row.icon;
          return (
            <div key={row.step} className="flex items-center gap-3.5 border-b border-border py-3.5">
              <Icon
                aria-hidden
                className={cn(
                  "size-5 shrink-0 transition-colors duration-300",
                  now ? "text-primary" : row.value ? "text-accent" : "text-input",
                )}
                stroke={1.75}
              />
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span
                  className={cn(
                    "text-xs font-medium transition-colors duration-300",
                    now ? "text-primary" : "text-muted",
                  )}
                >
                  {row.label}
                </span>
                <span
                  className={cn(
                    "min-w-0 text-sm font-medium",
                    now || row.value ? "text-foreground" : "text-input",
                  )}
                >
                  <SwapText
                    className="block truncate"
                    value={now ? t("choosing") : (row.value ?? "—")}
                  />
                </span>
              </div>
              {!now && row.value && reachable(row.step) && (
                <button
                  type="button"
                  onClick={() => goTo(row.step)}
                  className="rounded-sm text-xs font-medium text-primary hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  {t("edit")}
                </button>
              )}
            </div>
          );
        })}
      </div>
      {option ? (
        <div className="flex flex-col gap-1 pt-6">
          <div className="flex items-baseline justify-between">
            <span className="text-sm text-muted">{t("total")}</span>
            <span
              className={cn(
                "tracking-tight transition-[font-size] duration-200",
                total !== null
                  ? "font-display text-[32px] leading-10"
                  : "text-base font-semibold text-muted",
              )}
            >
              <SwapText value={total !== null ? format.price(total) : t("onRequest")} />
            </span>
          </div>
          <p className="text-xs text-muted">
            {total !== null ? t("payDriver") : t("onRequestHint")}
          </p>
        </div>
      ) : (
        <p className="pt-6 text-sm text-muted">{t(draft.classId ? "pickCar" : "pricesLater")}</p>
      )}
    </aside>
  );
}
