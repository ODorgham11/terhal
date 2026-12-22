"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { useInfiniteQuery } from "@tanstack/react-query";
import {
  IconArrowRight,
  IconChevronRight,
  IconHeadset,
  IconSteeringWheel,
} from "@tabler/icons-react";
import type { SiteTrip, TripStatus } from "@terhal/contracts";
import { DirectionalIcon } from "@/components/DirectionalIcon";
import { useLocalName } from "@/components/site/booking/places";
import { useSiteFormat } from "@/components/site/format";
import { Reveal } from "@/components/site/motion";
import { RequireBooker } from "@/components/session/RequireSession";
import { useWhatsApp } from "@/components/providers/Prelaunch";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { Skeleton } from "@/components/ui/Skeleton";
import { TabCount, Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/Tabs";
import { contact, displayPhone } from "@/lib/contact";
import { call, siteApi, useErrorMessage } from "@/lib/api";
import { cn } from "@/lib/cn";
import { siteRoutes } from "@/lib/session/routes";
import { sumAmounts } from "@/lib/money";
import { SiteStatusBadge } from "./SiteStatusBadge";

const tabs = ["upcoming", "past", "cancelled"] as const;
type Tab = (typeof tabs)[number];

const tabOf: Record<TripStatus, Tab> = {
  PENDING: "upcoming",
  CONFIRMED: "upcoming",
  IN_PROGRESS: "upcoming",
  AWAITING_REPORT: "past",
  COMPLETED: "past",
  CANCELLED: "cancelled",
};

const time = (trip: SiteTrip) => new Date(trip.pickupDate).getTime();

// Every trip of the booker, a page of 100 at a time: a customer has a handful, so the tabs split them in the browser.
export function useMyTrips() {
  return useInfiniteQuery({
    queryKey: ["site", "trips", "mine"],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      call(siteApi.trips.$get({ query: { limit: "100", cursor: pageParam } })),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
}

// The upcoming ones soonest first; past and cancelled ones latest first.
export function splitTrips(trips: SiteTrip[]) {
  const split: Record<Tab, SiteTrip[]> = { upcoming: [], past: [], cancelled: [] };
  for (const trip of trips) split[tabOf[trip.status]].push(trip);
  split.upcoming.sort((a, b) => time(a) - time(b));
  split.past.sort((a, b) => time(b) - time(a));
  split.cancelled.sort((a, b) => time(b) - time(a));
  return split;
}

// A booking with its return: both legs, outbound first, when they fall in the same tab. A return in another tab (the
// outbound done, the way back still to come) shows on its own there.
export function groupTrips(trips: SiteTrip[]) {
  const byId = new Map(trips.map((trip) => [trip.id, trip]));
  const placed = new Set<string>();
  const groups: SiteTrip[][] = [];
  for (const trip of trips) {
    if (placed.has(trip.id)) continue;
    const partner = byId.get(trip.returnTripId ?? trip.previousTripId ?? "");
    const group = partner ? (trip.returnTripId ? [trip, partner] : [partner, trip]) : [trip];
    for (const member of group) placed.add(member.id);
    groups.push(group);
  }
  return groups;
}

function TripCard({ trip, grouped = false }: { trip: SiteTrip; grouped?: boolean }) {
  const t = useTranslations("site.trips");
  const cars = useTranslations("site.cars");
  const name = useLocalName();
  const format = useSiteFormat();
  const className = name(trip.class);
  const vehicle = trip.assignment?.vehicle;
  const driver = trip.assignment?.driver;

  return (
    <Link
      href={siteRoutes.trip(trip.id)}
      className={cn(
        "group flex items-center gap-4 p-4 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none md:gap-6 md:p-6",
        grouped
          ? "transition-colors hover:bg-hover focus-visible:ring-inset"
          : "rounded-2xl border border-border bg-surface transition-shadow hover:shadow-lift",
      )}
    >
      <div className="flex w-16 shrink-0 flex-col items-center rounded-xl bg-primary-soft py-2.5 text-center md:w-20 md:py-3">
        <span className="text-xs text-accent">{format.month(trip.pickupDate)}</span>
        <span className="font-display text-[28px] leading-9 md:text-[32px]">
          {format.dayOfMonth(trip.pickupDate)}
        </span>
        <span className="text-xs text-muted">{format.time(trip.pickupDate)}</span>
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted">
          <SiteStatusBadge status={trip.status} />
          <span>
            <span dir="ltr">{trip.code}</span>
            {" · "}
            {t("classCar", { className, car: cars(trip.car) })}
            {trip.returnTripId && ` · ${t("returnBooked")}`}
            {trip.previousTripId && ` · ${t("returnLeg")}`}
          </span>
        </div>
        <p className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-base font-medium md:text-lg">
          <span>{name(trip.pickup)}</span>
          <DirectionalIcon
            icon={IconArrowRight}
            aria-hidden
            className="size-4 shrink-0 text-accent"
            stroke={2}
          />
          <span>{name(trip.dropoff)}</span>
        </p>
        {(driver || vehicle) && (
          <p className="flex items-center gap-2 text-sm text-muted">
            <IconSteeringWheel aria-hidden className="size-4 shrink-0" stroke={1.75} />
            {[
              driver?.firstName,
              vehicle && `${vehicle.color} ${vehicle.make} ${vehicle.model}`,
              vehicle?.plateNumber,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
        )}
        <TripPrice trip={trip} className="items-start md:hidden" />
      </div>
      <TripPrice trip={trip} className="hidden items-end md:flex" />
      <DirectionalIcon
        icon={IconChevronRight}
        aria-hidden
        className="size-5 shrink-0 text-muted transition-transform group-hover:translate-x-0.5 rtl:group-hover:-translate-x-0.5"
        stroke={1.75}
      />
    </Link>
  );
}

function TripPrice({ trip, className }: { trip: SiteTrip; className?: string }) {
  const t = useTranslations("site.trips");
  const format = useSiteFormat();
  // Only a trip still to come has a price to accept or to pay: a declined proposal stays PROPOSED on a cancelled trip.
  const open = tabOf[trip.status] === "upcoming";
  const proposed = open && trip.priceState === "PROPOSED";
  const note = proposed ? t("priceProposed") : open ? t("payDriver") : null;
  return (
    <div className={`flex shrink-0 flex-col gap-0.5 ${className}`}>
      {trip.totalPrice === null ? (
        <span className="text-sm font-medium text-muted">{t("priceRequested")}</span>
      ) : (
        <span className="text-lg font-semibold md:text-[22px]">
          {format.price(sumAmounts(trip.totalPrice, trip.extras.total))}
        </span>
      )}
      {note && trip.totalPrice !== null && (
        <span className={proposed ? "text-xs font-medium text-warning" : "text-xs text-muted"}>
          {note}
        </span>
      )}
    </div>
  );
}

function Trips() {
  const t = useTranslations("site.trips");
  const whatsapp = useWhatsApp();
  const errorMessage = useErrorMessage();
  const trips = useMyTrips();
  const split = splitTrips(trips.data?.pages.flatMap((page) => page.data) ?? []);

  return (
    <>
      {trips.isError && (
        <Alert tone="danger" title={errorMessage(trips.error)}>
          <Button variant="secondary" size="sm" onClick={() => void trips.refetch()}>
            {t("retry")}
          </Button>
        </Alert>
      )}
      <Tabs defaultValue="upcoming" className="flex flex-col gap-8">
        <TabsList aria-label={t("tabs")}>
          {tabs.map((tab) => (
            <TabsTrigger key={tab} value={tab}>
              {t(tab)}
              {trips.data && <TabCount>{split[tab].length}</TabCount>}
            </TabsTrigger>
          ))}
        </TabsList>
        {tabs.map((tab) => (
          <TabsContent key={tab} value={tab} className="flex flex-col gap-4 md:gap-6">
            {trips.isPending ? (
              <>
                <Skeleton className="h-32 w-full rounded-2xl" />
                <Skeleton className="h-32 w-full rounded-2xl" />
              </>
            ) : split[tab].length === 0 ? (
              <EmptyState
                title={t(`empty.${tab}`)}
                action={
                  tab === "upcoming" ? (
                    <Button asChild>
                      <Link href={siteRoutes.book}>{t("book")}</Link>
                    </Button>
                  ) : undefined
                }
              />
            ) : (
              groupTrips(split[tab]).map((group, index) => (
                <Reveal key={group[0]?.id} delay={Math.min(index, 6) * 0.05}>
                  {group.length === 1 && group[0] ? (
                    <TripCard trip={group[0]} />
                  ) : (
                    // One booking, both ways: the legs share a card, split by a line. Each leg lights up on its own.
                    <div className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface">
                      {group.map((trip) => (
                        <TripCard key={trip.id} trip={trip} grouped />
                      ))}
                    </div>
                  )}
                </Reveal>
              ))
            )}
            {trips.hasNextPage && (
              <Button
                variant="secondary"
                className="self-center"
                loading={trips.isFetchingNextPage}
                onClick={() => void trips.fetchNextPage()}
              >
                {t("more")}
              </Button>
            )}
          </TabsContent>
        ))}
      </Tabs>
      <p className="flex items-center gap-3 text-sm text-muted">
        <IconHeadset aria-hidden className="size-5 shrink-0 text-accent" stroke={1.75} />
        <span>
          {t.rich(whatsapp ? "help" : "helpPlain", {
            phone: () => <span dir="ltr">{displayPhone(contact.phone)}</span>,
          })}
        </span>
      </p>
    </>
  );
}

// My trips: the booker's trips in three tabs. Guests who confirmed their number see the trips booked with it.
export function TripList() {
  const t = useTranslations("site.trips");
  return (
    <main className="mx-auto flex w-full max-w-280 flex-col gap-8 px-5 pt-10 pb-20 md:px-10 md:pt-16">
      <div className="flex flex-wrap items-end justify-between gap-6">
        <div className="flex flex-col gap-2">
          <h1 className="font-display text-[40px] leading-12 tracking-tight md:text-5xl md:leading-14">
            {t("title")}
          </h1>
          <p className="text-base text-muted md:text-lg">{t("subtitle")}</p>
        </div>
        <Button asChild size="lg" className="max-md:hidden">
          <Link href={siteRoutes.book}>
            {t("book")}
            <DirectionalIcon icon={IconArrowRight} aria-hidden className="size-4.5" />
          </Link>
        </Button>
      </div>
      <RequireBooker loading={<Skeleton className="h-64 w-full rounded-2xl" />}>
        {() => <Trips />}
      </RequireBooker>
    </main>
  );
}
