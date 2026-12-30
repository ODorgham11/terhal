"use client";

import { useUpdatesOnWhatsApp } from "@/components/providers/GuestCodes";
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useQueryClient } from "@tanstack/react-query";
import {
  IconArrowRight,
  IconBrandWhatsapp,
  IconCar,
  IconMail,
  IconCash,
  IconCircleDot,
  IconMapPinFilled,
  IconMessage,
  IconRepeat,
  IconUser,
  IconUsers,
} from "@tabler/icons-react";
import type { BookTrip } from "@terhal/contracts";
import { DirectionalIcon } from "@/components/DirectionalIcon";
import type { Booker } from "@/components/session/RequireSession";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { call, isApiError, siteApi, useErrorMessage } from "@/lib/api";
import { useSiteFormat } from "../../format";
import type { BookingDraft } from "../draft";
import { StepHeading } from "../parts";
import { useGovernorateNames, usePlaceLabel } from "../places";
import { optionTotal, pickupInstant, pickupProblem, useQuote } from "../quote";
import type { StepId } from "../steps";
import { carIcons } from "./ChoiceSteps";

function Row({
  icon: Icon,
  label,
  children,
  onEdit,
}: {
  icon: typeof IconUser;
  label: string;
  children: React.ReactNode;
  onEdit: () => void;
}) {
  const t = useTranslations("site.book");
  return (
    <div className="flex items-start gap-3.5 border-b border-border py-4 last:border-b-0">
      <Icon aria-hidden className="mt-0.5 size-5 shrink-0 text-accent" stroke={1.75} />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-[13px] font-medium text-muted">{label}</span>
        <div className="text-base font-medium text-foreground">{children}</div>
      </div>
      <button
        type="button"
        onClick={onEdit}
        className="rounded-sm text-sm font-medium text-primary hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        {t("edit")}
      </button>
    </div>
  );
}

export function ReviewStep({
  draft,
  booker,
  goTo,
}: {
  draft: BookingDraft;
  booker: Booker;
  goTo: (step: StepId) => void;
}) {
  const t = useTranslations("site.book.review");
  const whatsapp = useUpdatesOnWhatsApp();
  const cars = useTranslations("site.cars");
  const book = useTranslations("site.book");
  const locale = useLocale();
  const router = useRouter();
  const client = useQueryClient();
  const format = useSiteFormat();
  const label = usePlaceLabel();
  const governorate = useGovernorateNames(draft);
  const errorMessage = useErrorMessage();
  const quote = useQuote(draft);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A booking of this draft that went through before its details changed, without the page hearing back.
  const [earlier, setEarlier] = useState<string | null>(null);

  const option = quote.data?.options.find(
    (candidate) => candidate.class.id === draft.classId && candidate.car === draft.car,
  );
  const withReturn = draft.withReturn === true;
  const total = option ? optionTotal(option, withReturn) : null;
  const pickupAt = pickupInstant(draft.date, draft.time);
  const returnAt = withReturn ? pickupInstant(draft.returnDate, draft.returnTime) : null;
  const className = option ? (locale === "ar" ? option.class.nameAr : option.class.nameEn) : "";
  const riderName =
    draft.rider === "someone"
      ? draft.clientName.trim()
      : `${booker.user.firstName} ${booker.user.lastName}`;
  const riderPhone = draft.rider === "someone" ? draft.clientPhone : booker.user.phone;
  const luggage = draft.largeLuggage + draft.mediumLuggage + draft.smallLuggage;

  const submit = async () => {
    if (!option || !draft.pickup || !draft.dropoff || !pickupAt || !draft.car || !draft.classId)
      return;
    setBusy(true);
    setError(null);
    setEarlier(null);
    const json: BookTrip = {
      classId: draft.classId,
      car: draft.car,
      pickup: draft.pickup.pin,
      dropoff: draft.dropoff.pin,
      pickupDate: pickupAt.toISOString(),
      passengers: draft.passengers,
      largeLuggage: draft.largeLuggage,
      mediumLuggage: draft.mediumLuggage,
      smallLuggage: draft.smallLuggage,
      ...(draft.rider === "someone" && {
        clientName: draft.clientName.trim(),
        clientPhone: draft.clientPhone,
      }),
      ...(draft.notes.trim() && { notes: draft.notes.trim() }),
      ...(option.price !== null && { expectedPrice: option.price }),
      ...(withReturn &&
        returnAt && {
          return: {
            pickupDate: returnAt.toISOString(),
            ...(option.returnPrice !== null && { expectedPrice: option.returnPrice }),
          },
        }),
    };
    try {
      const booked = await call(
        siteApi.trips.$post({ header: { "idempotency-key": draft.idempotencyKey }, json }),
      );
      void client.invalidateQueries({ queryKey: ["site", "trips"] });
      // The booked page forgets the draft once it's shown, so the wizard doesn't jump back to the start first.
      router.replace(`/booked/${booked.trip.id}`);
    } catch (failure) {
      setBusy(false);
      if (isApiError(failure) && failure.code === "PRICE_CHANGED") {
        await quote.refetch();
      }
      if (isApiError(failure) && failure.code === "PICKUP_TIME_INVALID") {
        // The way there is still fine, so it's the way back's time.
        return goTo(pickupProblem(pickupAt) === null ? "trip" : "when");
      }
      if (isApiError(failure) && failure.code === "ALREADY_BOOKED") {
        setEarlier(failure.tripId ?? null);
      }
      setError(errorMessage(failure));
    }
  };

  return (
    <div className="flex flex-col gap-8">
      <StepHeading eyebrow={t("eyebrow")} title={t("title")} body={t("body")} />
      <div className="grid max-w-320 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_22rem] xl:gap-10">
        <div className="rounded-2xl border border-border bg-surface px-5">
          <div className="flex items-start gap-3.5 border-b border-border py-4">
            <div className="flex flex-col items-center gap-1 pt-1">
              <IconCircleDot aria-hidden className="size-4 text-primary" stroke={2} />
              <span aria-hidden className="h-8 w-px bg-input" />
              <IconMapPinFilled aria-hidden className="size-4 text-primary" />
            </div>
            <div className="flex min-w-0 flex-1 flex-col gap-3">
              <div className="flex flex-col gap-0.5">
                <span className="text-[13px] font-medium text-muted">
                  {t("pickupAt", { when: pickupAt ? format.when(pickupAt) : "" })}
                </span>
                <span className="text-base font-medium">{draft.pickup && label(draft.pickup)}</span>
              </div>
              <div className="flex flex-col gap-0.5">
                <span className="text-[13px] font-medium text-muted">{t("dropoff")}</span>
                <span className="text-base font-medium">
                  {draft.dropoff && label(draft.dropoff)}
                </span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => goTo("pickup")}
              className="rounded-sm text-sm font-medium text-primary hover:underline"
            >
              {book("edit")}
            </button>
          </div>
          {withReturn && returnAt && (
            <Row icon={IconRepeat} label={t("return")} onEdit={() => goTo("trip")}>
              {format.when(returnAt)}
            </Row>
          )}
          <Row icon={IconUsers} label={t("load")} onEdit={() => goTo("passengers")}>
            {t("loadValue", { passengers: draft.passengers, bags: luggage })}
          </Row>
          <Row
            icon={draft.car ? carIcons[draft.car] : IconCar}
            label={t("classCar")}
            onEdit={() => goTo("class")}
          >
            {draft.car &&
              `${className} · ${cars(draft.car)} · ${t(withReturn ? "both" : "oneWay")}`}
          </Row>
          <Row icon={IconUser} label={t("passenger")} onEdit={() => goTo("rider")}>
            {riderName} · <span dir="ltr">{riderPhone}</span>
          </Row>
          {draft.notes.trim() && (
            <Row
              icon={IconMessage}
              label={governorate ? book("notes.address.label", { governorate }) : t("notes")}
              onEdit={() => goTo("notes")}
            >
              <span className="whitespace-pre-line">{draft.notes.trim()}</span>
            </Row>
          )}
        </div>

        <div className="flex flex-col gap-5 rounded-2xl border border-border bg-surface p-6 shadow-lift">
          <h2 className="text-base font-semibold">{t("price")}</h2>
          {option && (
            <dl className="flex flex-col gap-3 text-sm">
              <div className="flex justify-between gap-3">
                <dt className="text-muted">
                  {t("outbound", { class: className, car: draft.car ? cars(draft.car) : "" })}
                </dt>
                <dd>{option.price !== null ? format.price(option.price) : t("onRequest")}</dd>
              </div>
              {withReturn && (
                <div className="flex justify-between gap-3">
                  <dt className="text-muted">{t("returnLeg")}</dt>
                  <dd>
                    {option.returnPrice !== null
                      ? format.price(option.returnPrice)
                      : t("onRequest")}
                  </dd>
                </div>
              )}
              <div className="flex items-baseline justify-between gap-3 border-t border-border pt-3">
                <dt className="font-medium">{t("total")}</dt>
                <dd className="text-xl font-semibold">
                  {total !== null ? format.price(total) : t("onRequest")}
                </dd>
              </div>
              {withReturn && option.roundTripPrice && (
                <p className="-mt-1 text-xs text-muted">{t("roundTrip")}</p>
              )}
            </dl>
          )}
          <p className="flex items-start gap-2.5 rounded-xl bg-surface-muted p-3 text-sm text-muted">
            <IconCash aria-hidden className="mt-0.5 size-4.5 shrink-0 text-accent" stroke={1.75} />
            {total !== null ? t("payDriver") : t("requestHint")}
          </p>
          {/* By the button, not at the top: on a phone the top is out of sight from here. */}
          {error && (
            <Alert tone="danger" title={error}>
              {earlier && (
                <Link href={`/booked/${earlier}`} className="font-medium underline">
                  {t("earlier")}
                </Link>
              )}
            </Alert>
          )}
          <Button
            size="lg"
            loading={busy}
            disabled={!option}
            onClick={() => void submit()}
            className="h-13 rounded-[10px]"
          >
            {total !== null ? t("book", { price: format.price(total) }) : t("request")}
            {!busy && <DirectionalIcon icon={IconArrowRight} className="size-5" />}
          </Button>
          <p className="flex items-center gap-2 text-xs text-muted">
            {whatsapp ? (
              <IconBrandWhatsapp aria-hidden className="size-4 text-muted" stroke={1.75} />
            ) : (
              <IconMail aria-hidden className="size-4 text-muted" stroke={1.75} />
            )}
            {t(whatsapp ? "confirm" : "confirmPlain")}
          </p>
        </div>
      </div>
    </div>
  );
}
