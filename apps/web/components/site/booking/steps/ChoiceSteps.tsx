"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import {
  IconAward,
  IconBus,
  IconCar,
  IconCarSuv,
  IconInfoCircle,
  IconUser,
  IconUserPlus,
  IconUsersGroup,
} from "@tabler/icons-react";
import { carCapacity, Phone, type CarBody } from "@terhal/contracts";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Field } from "@/components/ui/Field";
import { Input } from "@/components/ui/Input";
import { PhoneInput } from "@/components/ui/PhoneInput";
import { Skeleton } from "@/components/ui/Skeleton";
import { Textarea } from "@/components/ui/Textarea";
import { useErrorMessage } from "@/lib/api";
import { cn } from "@/lib/cn";
import { useSiteFormat } from "../../format";
import { addressedEnds } from "../draft";
import { OptionCard, StepActions, StepHeading } from "../parts";
import { useGovernorateNames, usePlaceLabel } from "../places";
import { classChoices, optionTotal, useQuote } from "../quote";
import { riderDetailsValid } from "../steps";
import { StepForm, type StepProps } from "./TripSteps";

const classIcons = [IconCar, IconCarSuv, IconAward];
export const carIcons: Record<CarBody, typeof IconCar> = {
  SEDAN: IconCar,
  SUV: IconCarSuv,
  MINIVAN: IconUsersGroup,
  VAN: IconBus,
};

function Problem({ children }: { children: React.ReactNode }) {
  return (
    <p role="alert" className="flex items-center gap-2 text-sm text-danger">
      <IconInfoCircle aria-hidden className="size-4 shrink-0" stroke={1.75} />
      {children}
    </p>
  );
}

function QuoteLoading() {
  return (
    <div className="flex flex-col gap-3">
      {[0, 1, 2].map((row) => (
        <Skeleton key={row} className="h-21 rounded-2xl" />
      ))}
    </div>
  );
}

// The quote failed: the route isn't served, the two ends are the same place, or the API is unreachable.
function QuoteFailed({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const t = useTranslations("site.book");
  const message = useErrorMessage();
  return (
    <Alert tone="danger" title={message(error)}>
      <Button variant="secondary" size="sm" onClick={onRetry} className="mt-2">
        {t("retry")}
      </Button>
    </Alert>
  );
}

export function ClassStep({ draft, update, next, back }: StepProps) {
  const t = useTranslations("site.book.class");
  const locale = useLocale();
  const format = useSiteFormat();
  const quote = useQuote(draft);
  const [tried, setTried] = useState(false);
  const withReturn = draft.withReturn === true;
  const choices = classChoices(quote.data?.options ?? [], withReturn);
  const chosen = choices.find((choice) => choice.id === draft.classId && choice.fits);

  return (
    <StepForm onSubmit={() => (chosen ? next() : setTried(true))}>
      <StepHeading eyebrow={t("eyebrow")} title={t("title")} body={t("body")} />
      <div className="flex max-w-140 flex-col gap-3" role="radiogroup" aria-label={t("eyebrow")}>
        {quote.isPending ? (
          <QuoteLoading />
        ) : quote.isError ? (
          <QuoteFailed error={quote.error} onRetry={() => void quote.refetch()} />
        ) : (
          choices.map((choice, index) => {
            const description = locale === "ar" ? choice.descriptionAr : choice.descriptionEn;
            return (
              <OptionCard
                key={choice.id}
                icon={classIcons[index % classIcons.length] ?? IconCar}
                title={locale === "ar" ? choice.nameAr : choice.nameEn}
                description={choice.fits ? description : t("tooSmall")}
                meta={
                  choice.fits ? (
                    choice.from ? (
                      format.price(choice.from)
                    ) : (
                      <OnRequest>{t("onRequest")}</OnRequest>
                    )
                  ) : null
                }
                metaHint={choice.fits && choice.from ? t(withReturn ? "fromBoth" : "from") : null}
                selected={draft.classId === choice.id}
                disabled={!choice.fits}
                onSelect={() => {
                  // A new class may not have the car picked for the last one.
                  update({
                    classId: choice.id,
                    car: draft.classId === choice.id ? draft.car : null,
                  });
                }}
              />
            );
          })
        )}
        {tried && !chosen && !quote.isPending && !quote.isError && (
          <Problem>{t("required")}</Problem>
        )}
      </div>
      <StepActions onBack={back} />
    </StepForm>
  );
}

export function CarStep({ draft, update, next, back }: StepProps) {
  const t = useTranslations("site.book.car");
  const cars = useTranslations("site.cars");
  const locale = useLocale();
  const format = useSiteFormat();
  const label = usePlaceLabel();
  const quote = useQuote(draft);
  const [tried, setTried] = useState(false);
  const options = (quote.data?.options ?? []).filter((option) => option.class.id === draft.classId);
  const className = options[0]
    ? locale === "ar"
      ? options[0].class.nameAr
      : options[0].class.nameEn
    : "";
  const chosen = options.find((option) => option.car === draft.car && option.fits);
  const withReturn = draft.withReturn === true;

  return (
    <StepForm onSubmit={() => (chosen ? next() : setTried(true))}>
      <StepHeading
        eyebrow={t("eyebrow", { class: className })}
        title={t("title")}
        body={
          draft.pickup && draft.dropoff
            ? t(withReturn ? "bodyReturn" : "body", {
                from: label(draft.pickup),
                to: label(draft.dropoff),
              })
            : undefined
        }
      />
      <div className="flex max-w-140 flex-col gap-3" role="radiogroup" aria-label={t("title")}>
        {quote.isPending ? (
          <QuoteLoading />
        ) : quote.isError ? (
          <QuoteFailed error={quote.error} onRetry={() => void quote.refetch()} />
        ) : (
          options.map((option) => {
            const total = optionTotal(option, withReturn);
            const capacity = carCapacity[option.car];
            return (
              <OptionCard
                key={option.car}
                icon={carIcons[option.car]}
                title={cars(option.car)}
                description={
                  option.fits
                    ? t("capacity", {
                        passengers: capacity.passengers,
                        bags: capacity.largeLuggage,
                      })
                    : t("tooSmall")
                }
                meta={
                  option.fits ? (
                    total !== null ? (
                      format.price(total)
                    ) : (
                      <OnRequest>{t("onRequest")}</OnRequest>
                    )
                  ) : null
                }
                metaHint={
                  option.fits
                    ? total !== null
                      ? t(withReturn ? "bothWays" : "oneWay")
                      : t("onRequestHint")
                    : null
                }
                selected={draft.car === option.car}
                disabled={!option.fits}
                onSelect={() => update({ car: option.car })}
              />
            );
          })
        )}
        {tried && !chosen && !quote.isPending && !quote.isError && (
          <Problem>{t("required")}</Problem>
        )}
      </div>
      <StepActions onBack={back} />
    </StepForm>
  );
}

export function RiderStep({ draft, update, next, back }: StepProps) {
  const t = useTranslations("site.book.rider");
  const [tried, setTried] = useState(false);
  return (
    <StepForm onSubmit={() => (draft.rider ? next() : setTried(true))}>
      <StepHeading eyebrow={t("eyebrow")} title={t("title")} body={t("body")} />
      <div className="flex max-w-140 flex-col gap-3" role="radiogroup" aria-label={t("eyebrow")}>
        <OptionCard
          icon={IconUser}
          title={t("me")}
          description={t("meHint")}
          selected={draft.rider === "me"}
          onSelect={() => update({ rider: "me" })}
        />
        <OptionCard
          icon={IconUserPlus}
          title={t("someone")}
          description={t("someoneHint")}
          selected={draft.rider === "someone"}
          onSelect={() => update({ rider: "someone" })}
        />
        {tried && !draft.rider && <Problem>{t("required")}</Problem>}
      </div>
      <StepActions onBack={back} />
    </StepForm>
  );
}

export function RiderDetailsStep({ draft, update, next, back }: StepProps) {
  const t = useTranslations("site.book.riderDetails");
  const [tried, setTried] = useState(false);
  const nameProblem = draft.clientName.trim().length < 2;
  const phoneProblem = !Phone.safeParse(draft.clientPhone).success;
  return (
    <StepForm onSubmit={() => (riderDetailsValid(draft) ? next() : setTried(true))}>
      <StepHeading eyebrow={t("eyebrow")} title={t("title")} body={t("body")} />
      <div className="flex max-w-140 flex-col gap-4">
        <Field label={t("name")} error={tried && nameProblem ? t("nameRequired") : undefined}>
          <Input
            autoComplete="off"
            value={draft.clientName}
            onChange={(event) => update({ clientName: event.target.value })}
            startAdornment={<IconUser aria-hidden className="size-4.5" stroke={1.75} />}
            className="h-12"
            autoFocus
          />
        </Field>
        <Field label={t("phone")} error={tried && phoneProblem ? t("phoneRequired") : undefined}>
          <PhoneInput
            value={draft.clientPhone}
            onChange={(clientPhone) => update({ clientPhone })}
            countries="all"
          />
        </Field>
      </div>
      <StepActions onBack={back} />
    </StepForm>
  );
}

const noteChips = ["flight", "childSeat", "luggageHelp"] as const;

// Notes for the driver, optional, unless the trip starts or ends anywhere in a governorate: then they're the exact
// address, and the customer can't go on without it.
export function NotesStep({ draft, update, next, back }: StepProps) {
  const t = useTranslations("site.book.notes");
  const add = (text: string) => {
    const current = draft.notes.trim();
    update({ notes: (current ? `${current}\n${text}` : text).slice(0, 500) });
  };
  const [tried, setTried] = useState(false);
  const governorate = useGovernorateNames(draft);
  const given = draft.notes.trim() !== "";
  const textarea = (placeholder: string) => (
    <Textarea
      aria-label={governorate ? undefined : t("eyebrow")}
      value={draft.notes}
      maxLength={500}
      rows={4}
      placeholder={placeholder}
      onChange={(event) => update({ notes: event.target.value })}
      className="rounded-xl"
    />
  );
  const go = () => {
    if (governorate && !given) return setTried(true);
    update({ notesFor: addressedEnds(draft) });
    next();
  };
  return (
    <StepForm onSubmit={go}>
      {governorate ? (
        <StepHeading
          eyebrow={t("address.eyebrow")}
          title={t("address.title", { governorate })}
          body={t("address.body")}
        />
      ) : (
        <StepHeading eyebrow={t("eyebrow")} title={t("title")} body={t("body")} />
      )}
      <div className="flex max-w-140 flex-col gap-3">
        {governorate ? (
          <Field
            label={t("address.label", { governorate })}
            error={tried && !given ? t("address.required", { governorate }) : undefined}
            required
          >
            {textarea(t("address.placeholder"))}
          </Field>
        ) : (
          textarea(t("placeholder"))
        )}
        {/* With an address to give, the shortcuts wait for it: one of them alone would pass for it. */}
        <div className={cn("flex flex-wrap gap-2", governorate && !given && "hidden")}>
          {noteChips.map((chip) => (
            <button
              key={chip}
              type="button"
              onClick={() => add(t(`chips.${chip}.text`))}
              className="h-8 rounded-full border border-input bg-surface px-3 text-xs font-medium text-foreground transition-colors hover:bg-hover focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              + {t(`chips.${chip}.label`)}
            </button>
          ))}
        </div>
      </div>
      <StepActions onBack={back} continueLabel={given || governorate ? undefined : t("skip")} />
    </StepForm>
  );
}

// "On request" in place of a price: a little smaller and quieter than the prices beside it.
function OnRequest({ children }: { children: React.ReactNode }) {
  return <span className="text-sm font-medium text-muted">{children}</span>;
}
