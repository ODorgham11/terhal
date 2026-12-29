"use client";

import { useUpdatesOnWhatsApp } from "@/components/providers/GuestCodes";
import { useEffect } from "react";
import Image from "next/image";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { useQuery } from "@tanstack/react-query";
import { motion } from "motion/react";
import { IconArrowRight, IconCalendar, IconCar, IconCash, IconRoute } from "@tabler/icons-react";
import type { SiteTrip } from "@terhal/contracts";
import airport from "@/assets/site/airport.jpg";
import { DirectionalIcon } from "@/components/DirectionalIcon";
import { clearBookingDraft } from "@/components/site/booking/draft";
import { useLocalName } from "@/components/site/booking/places";
import { useSiteFormat } from "@/components/site/format";
import { Reveal, settle } from "@/components/site/motion";
import { SiteLogo } from "@/components/site/SiteHeader";
import { downloadCalendar } from "@/components/site/trips/calendar";
import { SiteStatusBadge } from "@/components/site/trips/SiteStatusBadge";
import { RequireBooker } from "@/components/session/RequireSession";
import { Button } from "@/components/ui/Button";
import { Skeleton } from "@/components/ui/Skeleton";
import { call, siteApi } from "@/lib/api";
import { siteRoutes } from "@/lib/session/routes";

const useBookedTrip = (id: string | null) =>
  useQuery({
    queryKey: ["site", "trips", id],
    queryFn: () => call(siteApi.trips[":id"].$get({ param: { id: id ?? "" } })),
    enabled: id !== null,
  });

const useRoute = () => {
  const locale = useLocale();
  const name = useLocalName();
  return (trip: SiteTrip) =>
    `${name(trip.pickup)} ${locale === "ar" ? "←" : "→"} ${name(trip.dropoff)}`;
};

// One trip of the booking: its code, when, where, the car and the price. The way back has the same car as the way there,
// so it isn't said twice.
function TripSummary({ trip, isReturn = false }: { trip: SiteTrip; isReturn?: boolean }) {
  const t = useTranslations("site.booked");
  const cars = useTranslations("site.cars");
  const name = useLocalName();
  const route = useRoute();
  const format = useSiteFormat();
  return (
    <>
      <div className="flex items-start justify-between gap-3">
        <div className="flex flex-col gap-0.5">
          <span className="text-xs text-muted">{t(isReturn ? "returnCode" : "code")}</span>
          <span dir="ltr" className="text-lg font-semibold tracking-wide">
            {trip.code}
          </span>
        </div>
        <SiteStatusBadge status={trip.status} />
      </div>
      <ul className="flex flex-col gap-3 text-sm">
        <li className="flex items-center gap-3">
          <IconCalendar aria-hidden className="size-4.5 text-accent" stroke={1.75} />
          {format.longWhen(trip.pickupDate)}
        </li>
        <li className="flex items-center gap-3">
          <IconRoute aria-hidden className="size-4.5 text-accent" stroke={1.75} />
          {route(trip)}
        </li>
        {!isReturn && (
          <li className="flex items-center gap-3">
            <IconCar aria-hidden className="size-4.5 text-accent" stroke={1.75} />
            {t("car", {
              class: name(trip.class),
              car: cars(trip.car),
              passengers: trip.passengers,
            })}
          </li>
        )}
        <li className="flex items-center gap-3">
          <IconCash aria-hidden className="size-4.5 text-accent" stroke={1.75} />
          {trip.totalPrice
            ? t("price", { price: format.price(trip.totalPrice) })
            : t("priceRequested")}
        </li>
      </ul>
    </>
  );
}

// What both ways cost, once both have a price and neither is cancelled.
const bothWays = (there: SiteTrip, back: SiteTrip) =>
  there.totalPrice && back.totalPrice && there.status !== "CANCELLED" && back.status !== "CANCELLED"
    ? Number(there.totalPrice) + Number(back.totalPrice)
    : null;

function BookedTrip({ id, firstName, guest }: { id: string; firstName: string; guest: boolean }) {
  const t = useTranslations("site.booked");
  const whatsapp = useUpdatesOnWhatsApp();
  const name = useLocalName();
  const route = useRoute();
  const format = useSiteFormat();
  const trip = useBookedTrip(id);
  const returnTrip = useBookedTrip(trip.data?.returnTripId ?? null);

  // The draft is booked: forget it, so the next booking starts fresh.
  useEffect(() => clearBookingDraft(), []);

  if (!trip.data) {
    return (
      <div className="flex max-w-140 flex-col gap-4">
        <Skeleton className="size-12 rounded-full" />
        <Skeleton className="h-12 w-4/5" />
        <Skeleton className="h-48 w-full rounded-2xl" />
      </div>
    );
  }

  const booked = trip.data;
  const back = booked.returnTripId ? returnTrip.data : undefined;
  const total = back ? bothWays(booked, back) : null;
  const event = (leg: SiteTrip) => ({
    trip: leg,
    title: t("calendarTitle", { route: route(leg) }),
    place: name(leg.pickup),
  });
  return (
    <div className="flex max-w-140 flex-col gap-7">
      <motion.span
        className="flex size-12 items-center justify-center rounded-full bg-success-soft text-success"
        initial={{ scale: 0.4, opacity: 0 }}
        animate={{
          scale: 1,
          opacity: 1,
          transition: { type: "spring", stiffness: 380, damping: 18 },
        }}
      >
        {/* The check draws itself once the circle lands. */}
        <svg aria-hidden viewBox="0 0 24 24" className="size-6" fill="none" stroke="currentColor">
          <motion.path
            d="M5 12l5 5l10 -10"
            strokeWidth={2.25}
            strokeLinecap="round"
            strokeLinejoin="round"
            initial={{ pathLength: 0 }}
            animate={{ pathLength: 1, transition: { duration: 0.4, ease: settle, delay: 0.2 } }}
          />
        </svg>
      </motion.span>
      <Reveal delay={0.1} className="flex flex-col gap-3">
        <h1 className="font-display text-[34px] leading-10 tracking-tight md:text-5xl md:leading-14">
          {t("title", { name: firstName })}
        </h1>
        <p className="text-base leading-7 text-muted md:text-lg">
          {booked.priceState === "REQUESTED"
            ? t(whatsapp ? "bodyRequested" : "bodyRequestedPlain")
            : t(whatsapp ? "body" : "bodyPlain")}
        </p>
      </Reveal>
      <Reveal
        delay={0.2}
        className="flex flex-col gap-4 rounded-2xl border border-border bg-surface p-5 md:p-6"
      >
        <TripSummary trip={booked} />
        {booked.returnTripId && (
          <div className="flex flex-col gap-4 border-t border-border pt-4">
            {back ? (
              <TripSummary trip={back} isReturn />
            ) : returnTrip.isError ? (
              <p className="text-sm">{t("returnBooked")}</p>
            ) : (
              <Skeleton className="h-28 w-full rounded-xl" />
            )}
          </div>
        )}
        {total !== null && (
          <p className="flex items-baseline justify-between gap-3 border-t border-border pt-4">
            <span className="text-sm font-medium">{t("total")}</span>
            <span className="text-xl font-semibold">{format.price(total)}</span>
          </p>
        )}
      </Reveal>
      <Reveal delay={0.3} className="flex flex-wrap gap-3">
        <Button asChild size="lg" className="h-13 rounded-[10px]">
          <Link href={siteRoutes.trip(booked.id)}>
            {t("viewTrip")}
            <DirectionalIcon icon={IconArrowRight} className="size-5" />
          </Link>
        </Button>
        <Button
          variant="secondary"
          size="lg"
          className="h-13 rounded-[10px]"
          // The return would be left out while it loads.
          disabled={booked.returnTripId !== null && returnTrip.isPending}
          onClick={() => downloadCalendar(back ? [event(booked), event(back)] : [event(booked)])}
        >
          {t("calendar")}
        </Button>
      </Reveal>
      {guest && (
        <div className="flex flex-col gap-3 rounded-2xl border border-border bg-surface p-5 lg:hidden">
          <GuestNudge />
        </div>
      )}
    </div>
  );
}

function GuestNudge() {
  const t = useTranslations("site.booked");
  return (
    <>
      <p className="text-sm font-semibold">{t("keepTitle")}</p>
      <p className="text-sm text-muted">{t("keepBody")}</p>
      <Button asChild variant="secondary" size="sm" className="self-start">
        <Link href={siteRoutes.signUp}>{t("keepAction")}</Link>
      </Button>
    </>
  );
}

// After booking: the trip's code and details, a way to it and to the calendar, and for a guest a nudge to make an
// account. The photo fills the right half on a wide screen, as in the Figma.
export function Booked({ id }: { id: string }) {
  const t = useTranslations("site.booked");
  return (
    <div className="flex min-h-dvh flex-col bg-background">
      <header className="border-b border-border">
        <div className="flex h-16 items-center justify-between gap-4 px-5 md:h-18 md:px-10 xl:px-20">
          <SiteLogo />
          <div className="flex items-center gap-2">
            <Button asChild variant="ghost" className="hidden sm:inline-flex">
              <Link href={siteRoutes.trips}>{t("myTrips")}</Link>
            </Button>
            <Button asChild variant="secondary">
              <Link href={siteRoutes.book}>{t("bookAnother")}</Link>
            </Button>
          </div>
        </div>
      </header>
      <RequireBooker>
        {(booker) => (
          <div className="flex flex-1">
            <main className="flex-1 px-5 pt-10 pb-14 md:px-10 md:pt-16 lg:ps-24 xl:ps-40">
              <BookedTrip
                id={id}
                firstName={booker.user.firstName}
                guest={booker.kind === "guest"}
              />
            </main>
            <div className="relative hidden w-[42%] shrink-0 lg:block">
              <Image
                src={airport}
                alt=""
                fill
                placeholder="blur"
                sizes="42vw"
                className="object-cover"
              />
              {booker.kind === "guest" && (
                <div className="absolute end-8 bottom-8 flex max-w-80 flex-col gap-3 rounded-2xl bg-surface p-5 shadow-lift">
                  <GuestNudge />
                </div>
              )}
            </div>
          </div>
        )}
      </RequireBooker>
    </div>
  );
}
