"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  IconArrowLeft,
  IconCheck,
  IconFlag,
  IconMapPin,
  IconMessage,
  IconRoute,
  IconSteeringWheel,
  IconUsers,
  IconX,
} from "@tabler/icons-react";
import type { SiteTrip } from "@terhal/contracts";
import { DirectionalIcon } from "@/components/DirectionalIcon";
import { useLocalName } from "@/components/site/booking/places";
import { useSiteFormat } from "@/components/site/format";
import { Reveal } from "@/components/site/motion";
import { RequireBooker } from "@/components/session/RequireSession";
import { useUpdatesOnWhatsApp } from "@/components/providers/GuestCodes";
import { useWhatsApp } from "@/components/providers/Prelaunch";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Dialog, DialogClose, DialogContent, DialogFooter } from "@/components/ui/Dialog";
import { Field } from "@/components/ui/Field";
import { Skeleton } from "@/components/ui/Skeleton";
import { Textarea } from "@/components/ui/Textarea";
import { toast } from "@/components/ui/Toast";
import { call, isApiError, siteApi, useErrorMessage } from "@/lib/api";
import { contact } from "@/lib/contact";
import { cn } from "@/lib/cn";
import { siteRoutes } from "@/lib/session/routes";
import { whatsappLink } from "@/lib/whatsapp";
import { sumAmounts } from "@/lib/money";
import { SiteStatusBadge } from "./SiteStatusBadge";

const tripKey = (id: string) => ["site", "trips", id];

const useTrip = (id: string | null) =>
  useQuery({
    queryKey: tripKey(id ?? ""),
    queryFn: () => call(siteApi.trips[":id"].$get({ param: { id: id! } })),
    enabled: id !== null,
  });

const card = "rounded-2xl border border-border bg-surface";

// Done, whether or not its driver has reported yet: nothing left to pay or change.
const isDone = (trip: SiteTrip) => trip.status === "AWAITING_REPORT" || trip.status === "COMPLETED";

// --- The status, step by step ---

const steps = ["booked", "confirmed", "assigned", "onTheWay", "arrived"] as const;

const reached = (trip: SiteTrip) => {
  switch (trip.status) {
    case "PENDING":
      return 0;
    case "CONFIRMED":
      return trip.assignment ? 2 : 1;
    case "IN_PROGRESS":
      return 3;
    default:
      return 4;
  }
};

function Timeline({ trip }: { trip: SiteTrip }) {
  const t = useTranslations("site.trip.steps");
  const format = useSiteFormat();
  const at = reached(trip);
  return (
    <ol className={cn(card, "flex flex-col gap-4 p-6 md:flex-row md:gap-0 md:p-7")}>
      {steps.map((step, index) => {
        const done = index < at || (index === at && index === steps.length - 1);
        const current = index === at && !done;
        return (
          <li
            key={step}
            className="relative flex flex-1 gap-3 md:flex-col md:items-center md:gap-3 md:text-center"
          >
            {index < steps.length - 1 && (
              <span
                aria-hidden
                className="absolute start-2.75 top-6 bottom-[-16px] w-0.5 bg-border md:start-[calc(50%+0.75rem)] md:end-[calc(0.75rem-50%)] md:top-2.75 md:bottom-auto md:h-0.5 md:w-auto"
              >
                {/* The road so far fills in, one leg after another. */}
                {index < at && (
                  <span
                    className="absolute inset-0 origin-top animate-[grow_0.45s_cubic-bezier(0.22,1,0.36,1)_both] bg-primary md:origin-left rtl:md:origin-right"
                    style={{ animationDelay: `${String(150 + index * 180)}ms` }}
                  />
                )}
              </span>
            )}
            <span
              className={cn(
                "relative flex size-6 shrink-0 items-center justify-center rounded-full",
                done && "bg-primary text-primary-foreground",
                current && "bg-primary ring-4 ring-primary-soft",
                !done && !current && "border-2 border-border bg-surface",
              )}
            >
              {done && <IconCheck aria-hidden className="size-3.5" stroke={3} />}
              {current && (
                <>
                  <span className="absolute inset-0 animate-ping rounded-full bg-primary/30 [animation-duration:2s] motion-reduce:hidden" />
                  <span className="size-2 rounded-full bg-primary-foreground" />
                </>
              )}
            </span>
            <div className="flex flex-col gap-1">
              <span
                className={cn("text-sm leading-6 font-medium", index > at && "text-muted")}
                aria-current={current ? "step" : undefined}
              >
                {t(step)}
              </span>
              {index === 0 && (
                <span className="text-xs text-muted">{format.day(trip.createdAt)}</span>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

// --- Who drives ---

function DriverCard({ trip }: { trip: SiteTrip }) {
  const t = useTranslations("site.trip");
  const whatsapp = useWhatsApp();
  const assignment = trip.assignment;
  if (!assignment) return null;
  const { driver, vehicle } = assignment;
  const car = vehicle && `${vehicle.color} ${vehicle.make} ${vehicle.model}`;
  return (
    <section className={cn(card, "flex flex-wrap items-center gap-5 p-6")}>
      <span className="flex size-14 shrink-0 items-center justify-center rounded-full bg-primary-soft text-accent">
        <IconSteeringWheel aria-hidden className="size-7" stroke={1.5} />
      </span>
      <div className="flex min-w-0 flex-1 basis-48 flex-col gap-0.5">
        <span className="text-xs text-muted">{t("driver")}</span>
        <span className="text-xl font-semibold">{driver?.firstName ?? t("partnerDriver")}</span>
        {vehicle && (
          <span className="text-base text-muted">
            {car} ·{" "}
            <span dir="ltr" className="whitespace-nowrap">
              {vehicle.plateNumber}
            </span>
          </span>
        )}
      </div>
      {driver && (
        <div className="flex gap-3 max-sm:w-full max-sm:*:flex-1">
          <Button asChild variant={whatsapp ? "secondary" : "primary"}>
            <a href={`tel:${driver.phone}`}>{t("call")}</a>
          </Button>
          {whatsapp && (
            <Button asChild>
              <a href={whatsappLink(driver.phone)} target="_blank" rel="noreferrer">
                {t("whatsapp")}
              </a>
            </Button>
          )}
        </div>
      )}
    </section>
  );
}

// --- What was booked ---

function Row({
  icon: Icon,
  label,
  children,
}: {
  icon: typeof IconMapPin;
  label: string;
  children: ReactNode;
}) {
  return (
    <li className="flex gap-4 border-b border-border py-3 first:pt-0 last:border-0 last:pb-0">
      <Icon aria-hidden className="mt-0.5 size-5 shrink-0 text-accent" stroke={1.75} />
      <div className="flex min-w-0 flex-col">
        <span className="text-xs text-muted">{label}</span>
        <span className="text-base">{children}</span>
      </div>
    </li>
  );
}

function Details({ trip, other }: { trip: SiteTrip; other: SiteTrip | undefined }) {
  const t = useTranslations("site.trip");
  const book = useTranslations("site.book.summary");
  const name = useLocalName();
  const format = useSiteFormat();
  const bags = [
    trip.largeLuggage && book("large", { count: trip.largeLuggage }),
    trip.mediumLuggage && book("medium", { count: trip.mediumLuggage }),
    trip.smallLuggage && book("small", { count: trip.smallLuggage }),
  ].filter(Boolean);
  const linked = trip.returnTripId ?? trip.previousTripId;
  return (
    <ul className={cn(card, "flex flex-col p-6")}>
      <Row icon={IconMapPin} label={t("pickup")}>
        {name(trip.pickup)}
      </Row>
      <Row icon={IconFlag} label={t("dropoff")}>
        {name(trip.dropoff)}
      </Row>
      <Row icon={IconUsers} label={t("people")}>
        {[book("passengerCount", { count: trip.passengers }), ...bags].join(" · ")}
      </Row>
      {trip.notes && (
        <Row icon={IconMessage} label={t("note")}>
          <span dir="auto">{trip.notes}</span>
        </Row>
      )}
      {linked && (
        <Row icon={IconRoute} label={t(trip.returnTripId ? "return" : "outbound")}>
          <Link href={siteRoutes.trip(linked)} className="text-primary hover:underline">
            {other ? (
              <>
                {format.when(other.pickupDate)} · <span dir="ltr">{other.code}</span>
              </>
            ) : (
              t("viewLeg")
            )}
          </Link>
        </Row>
      )}
    </ul>
  );
}

// --- The price, and answering a proposed one ---

function PriceCard({ trip, other }: { trip: SiteTrip; other: SiteTrip | undefined }) {
  const t = useTranslations("site.trip");
  const whatsapp = useUpdatesOnWhatsApp();
  const format = useSiteFormat();
  const errorMessage = useErrorMessage();
  const client = useQueryClient();
  const [declining, setDeclining] = useState(false);
  // Every proposed leg of the booking is answered together. Only a pending one has an answer to give: a leg cancelled
  // with its price unanswered, or because it was declined, stays PROPOSED.
  const proposed = [trip, other].filter(
    (leg): leg is SiteTrip => leg?.status === "PENDING" && leg.priceState === "PROPOSED",
  );
  const proposedTotal = proposed.reduce((sum, leg) => sum + Number(leg.totalPrice ?? 0), 0);
  const refresh = () => client.invalidateQueries({ queryKey: ["site", "trips"] });

  const accept = useMutation({
    mutationFn: () =>
      call(
        siteApi.trips[":id"].price.accept.$post({
          param: { id: trip.id },
          json: { expectedPrice: proposedTotal.toFixed(2) },
        }),
      ),
    onSuccess: () => {
      toast.success(t("accepted"));
      void refresh();
    },
    onError: (failure) => {
      toast.error(errorMessage(failure));
      if (isApiError(failure) && failure.code === "PRICE_CHANGED") void refresh();
    },
  });
  const decline = useMutation({
    mutationFn: () =>
      call(siteApi.trips[":id"].price.decline.$post({ param: { id: trip.id }, json: {} })),
    onSuccess: () => {
      setDeclining(false);
      toast.success(t("declined"));
      void refresh();
    },
    onError: (failure) => toast.error(errorMessage(failure)),
  });

  const returnPrice = trip.returnTripId && other?.status !== "CANCELLED" && other?.totalPrice;

  return (
    <section className={cn(card, "flex flex-col gap-4 p-7")}>
      {trip.totalPrice === null ? (
        <div className="flex flex-col gap-1">
          <span className="text-sm text-muted">{t("price")}</span>
          <span className="font-display text-3xl">{t("priceRequested")}</span>
          <p className="text-sm text-muted">
            {t(whatsapp ? "priceRequestedBody" : "priceRequestedBodyPlain")}
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-1">
          <span className="text-sm text-muted">{t("price")}</span>
          <span className="font-display text-5xl leading-14 tracking-tight">
            {format.price(sumAmounts(trip.totalPrice, trip.extras.total))}
          </span>
          {Number(trip.extras.total) > 0 && (
            // The extras on their own lines (docs/decisions.md, Extras).
            <dl className="mt-2 flex flex-col gap-1.5 text-sm">
              <div className="flex justify-between gap-4">
                <dt className="text-muted">{t("tripPrice")}</dt>
                <dd>{format.price(trip.totalPrice)}</dd>
              </div>
              {trip.extras.stops > 0 && (
                <div className="flex justify-between gap-4">
                  <dt className="text-muted">
                    {t("extraStops", {
                      count: trip.extras.stops,
                      price: format.price(trip.extras.extraStopRate),
                    })}
                  </dt>
                  <dd>{format.price(trip.extras.stopsPrice)}</dd>
                </div>
              )}
              {trip.extras.chargedWaitingMinutes > 0 && (
                <div className="flex justify-between gap-4">
                  <dt className="text-muted">
                    {t("waiting", {
                      hours: Math.floor(trip.extras.chargedWaitingMinutes / 60),
                      minutes: trip.extras.chargedWaitingMinutes % 60,
                    })}
                  </dt>
                  <dd>{format.price(trip.extras.waitingPrice)}</dd>
                </div>
              )}
            </dl>
          )}
          {!isDone(trip) && (
            <p className="text-sm text-muted">
              {trip.status === "CANCELLED"
                ? t("priceCancelled")
                : returnPrice
                  ? t("priceBodyReturn", { price: format.price(returnPrice) })
                  : t("priceBody")}
            </p>
          )}
        </div>
      )}
      {proposed.length > 0 && trip.status === "PENDING" && (
        <div className="flex flex-col gap-3 border-t border-border pt-4">
          <p className="text-sm">
            {proposed.length > 1
              ? t("proposedBoth", { price: format.price(proposedTotal) })
              : t("proposed")}
          </p>
          <div className="flex gap-3">
            <Button loading={accept.isPending} onClick={() => accept.mutate()}>
              {t("accept")}
            </Button>
            <Button variant="secondary" onClick={() => setDeclining(true)}>
              {t("decline")}
            </Button>
          </div>
          <Dialog open={declining} onOpenChange={setDeclining}>
            <DialogContent title={t("declineTitle")} description={t("declineBody")}>
              <DialogFooter>
                <DialogClose asChild>
                  <Button variant="secondary">{t("keep")}</Button>
                </DialogClose>
                <Button
                  variant="danger"
                  loading={decline.isPending}
                  onClick={() => decline.mutate()}
                >
                  {t("declineConfirm")}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </div>
      )}
    </section>
  );
}

// --- Changing or cancelling ---

function HelpCard({ trip, other }: { trip: SiteTrip; other: SiteTrip | undefined }) {
  const t = useTranslations("site.trip");
  const whatsapp = useWhatsApp();
  const errorMessage = useErrorMessage();
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const cancel = useMutation({
    mutationFn: () =>
      call(
        siteApi.trips[":id"].cancel.$post({
          param: { id: trip.id },
          json: reason.trim() ? { reason: reason.trim() } : {},
        }),
      ),
    onSuccess: ({ data }) => {
      setOpen(false);
      // One leg of the two: the outbound had started, so only the return went.
      toast.success(t(trip.previousTripId && data.length === 1 ? "cancelledReturn" : "cancelled"));
      void client.invalidateQueries({ queryKey: ["site", "trips"] });
    },
    onError: (failure) => toast.error(errorMessage(failure)),
  });
  const finished = trip.status === "CANCELLED" || isDone(trip);
  // Cancelling takes the other leg along, unless it's cancelled already.
  const linked = (trip.returnTripId ?? trip.previousTripId) && other?.status !== "CANCELLED";
  // The return on its own: cancelling leaves an outbound that has started, or was cancelled already, as it is.
  const returnOnly =
    trip.previousTripId !== null &&
    other !== undefined &&
    other.status !== "PENDING" &&
    other.status !== "CONFIRMED";

  return (
    <section className={cn(card, "flex flex-col gap-4 p-7")}>
      <div className="flex flex-col gap-1">
        <h2 className="text-base font-semibold">
          {t(isDone(trip) ? "helpTitleDone" : "helpTitle")}
        </h2>
        <p className="text-sm text-muted">{t(whatsapp ? "helpBody" : "helpBodyPlain")}</p>
      </div>
      <Button asChild variant="secondary">
        {whatsapp ? (
          <a href={whatsappLink(contact.whatsapp)} target="_blank" rel="noreferrer">
            {t("messageUs")}
          </a>
        ) : (
          <a href={`tel:${contact.phone}`}>{t("callUs")}</a>
        )}
      </Button>
      {!finished && (
        <div className="flex flex-col gap-1.5 border-t border-border pt-4">
          {trip.status === "PENDING" ? (
            <>
              <button
                type="button"
                onClick={() => setOpen(true)}
                className="flex items-center gap-2 self-start text-sm font-medium text-danger hover:underline"
              >
                <IconX aria-hidden className="size-4" stroke={2} />
                {t("cancel")}
              </button>
              <span className="text-xs text-muted">{t("cancelFree")}</span>
            </>
          ) : (
            <span className="text-xs text-muted">
              {t(whatsapp ? "callToCancel" : "callToCancelPlain")}
            </span>
          )}
        </div>
      )}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          title={t(returnOnly ? "cancelTitleReturnOnly" : "cancelTitle")}
          description={t(
            returnOnly ? "cancelBodyReturnOnly" : linked ? "cancelBodyReturn" : "cancelBody",
          )}
        >
          <Field label={t("cancelReason")} optional>
            <Textarea rows={3} value={reason} onChange={(event) => setReason(event.target.value)} />
          </Field>
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="secondary">{t("keep")}</Button>
            </DialogClose>
            <Button variant="danger" loading={cancel.isPending} onClick={() => cancel.mutate()}>
              {t(returnOnly ? "cancelConfirmReturnOnly" : "cancelConfirm")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}

function Trip({ id }: { id: string }) {
  const t = useTranslations("site.trip");
  const cars = useTranslations("site.cars");
  const name = useLocalName();
  const format = useSiteFormat();
  const errorMessage = useErrorMessage();
  const trip = useTrip(id);
  const other = useTrip(trip.data ? (trip.data.returnTripId ?? trip.data.previousTripId) : null);

  if (trip.isError) return <Alert tone="danger" title={errorMessage(trip.error)} />;
  if (!trip.data) {
    return (
      <div className="flex flex-col gap-4">
        <Skeleton className="h-6 w-40" />
        <Skeleton className="h-14 w-3/4" />
        <Skeleton className="h-64 w-full rounded-2xl" />
      </div>
    );
  }

  const shown = trip.data;
  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-col gap-3">
        <div className="flex items-center gap-3 text-sm text-muted">
          <SiteStatusBadge status={shown.status} />
          <span dir="ltr">{shown.code}</span>
        </div>
        <h1 className="font-display text-[34px] leading-10 tracking-tight md:text-5xl md:leading-14">
          {t("title", { from: name(shown.pickup), to: name(shown.dropoff) })}
        </h1>
        <p className="text-base text-muted md:text-lg">
          {format.longWhen(shown.pickupDate)} · {name(shown.class)} {cars(shown.car)}
        </p>
      </div>
      <div className="grid items-start gap-6 lg:grid-cols-[1fr_380px]">
        <div className="flex flex-col gap-6">
          <Reveal>
            {shown.status === "CANCELLED" ? (
              <Alert tone="danger" title={t("cancelledTitle")}>
                {t("cancelledBody")}
              </Alert>
            ) : (
              <Timeline trip={shown} />
            )}
          </Reveal>
          {shown.status !== "CANCELLED" && shown.assignment && (
            <Reveal delay={0.08}>
              <DriverCard trip={shown} />
            </Reveal>
          )}
          <Reveal delay={0.16}>
            <Details trip={shown} other={other.data} />
          </Reveal>
        </div>
        <div className="flex flex-col gap-6">
          <Reveal delay={0.12}>
            <PriceCard trip={shown} other={other.data} />
          </Reveal>
          <Reveal delay={0.2}>
            <HelpCard trip={shown} other={other.data} />
          </Reveal>
        </div>
      </div>
    </div>
  );
}

// One of the booker's trips: where it's at, who drives, what was booked, its price, and cancelling it.
export function TripDetail({ id }: { id: string }) {
  const t = useTranslations("site.trip");
  return (
    <main className="mx-auto flex w-full max-w-280 flex-col gap-6 px-5 pt-10 pb-20 md:px-10 md:pt-14">
      <Link
        href={siteRoutes.trips}
        className="flex items-center gap-2 self-start text-sm font-medium text-primary hover:underline"
      >
        <DirectionalIcon icon={IconArrowLeft} aria-hidden className="size-4" stroke={2} />
        {t("back")}
      </Link>
      <RequireBooker loading={<Skeleton className="h-64 w-full rounded-2xl" />}>
        {() => <Trip id={id} />}
      </RequireBooker>
    </main>
  );
}
