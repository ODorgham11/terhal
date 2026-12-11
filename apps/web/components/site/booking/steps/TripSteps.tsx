"use client";

import { useWhatsApp } from "@/components/providers/Prelaunch";
import { useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import {
  IconArrowRight,
  IconBackpack,
  IconBriefcase,
  IconInfoCircle,
  IconLuggage,
  IconRepeat,
  IconUsers,
} from "@tabler/icons-react";
import { BOOKING_HORIZON_DAYS, BOOKING_LEAD_HOURS, carCapacity } from "@terhal/contracts";
import { cairoParts } from "@/components/staff/booking/cairo";
import { DatePicker, TimePicker } from "@/components/ui/DatePicker";
import { Field } from "@/components/ui/Field";
import { cn } from "@/lib/cn";
import { useSiteFormat } from "../../format";
import type { BookingDraft } from "../draft";
import { CounterCard, CounterRow, OptionCard, StepActions, StepHeading } from "../parts";
import { PlacePicker } from "../PlacePicker";
import { pickupInstant, pickupProblem, type PickupProblem } from "../quote";

export type StepProps = {
  draft: BookingDraft;
  update: (change: Partial<BookingDraft>) => void;
  next: () => void;
  back?: () => void;
};

// A step's form: Continue submits it, so Enter moves on from any field.
export function StepForm({
  onSubmit,
  children,
}: {
  onSubmit: () => void;
  children: React.ReactNode;
}) {
  return (
    <form
      noValidate
      className="flex flex-col gap-8"
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      {children}
    </form>
  );
}

function Problem({ children }: { children: React.ReactNode }) {
  return (
    <p role="alert" className="flex items-center gap-2 text-sm text-danger">
      <IconInfoCircle aria-hidden className="size-4 shrink-0" stroke={1.75} />
      {children}
    </p>
  );
}

export function PickupStep({ draft, update, next }: StepProps) {
  const t = useTranslations("site.book.pickup");
  const [tried, setTried] = useState(false);
  return (
    <StepForm onSubmit={() => (draft.pickup ? next() : setTried(true))}>
      <StepHeading eyebrow={t("eyebrow")} title={t("title")} body={t("body")} />
      <div className="flex max-w-140 flex-col gap-3">
        <PlacePicker
          value={draft.pickup}
          onChange={(pickup) => update({ pickup })}
          placeholder={t("placeholder")}
          label={t("eyebrow")}
          locate
          autoFocus
        />
        {tried && !draft.pickup && <Problem>{t("required")}</Problem>}
      </div>
      <StepActions />
    </StepForm>
  );
}

export function DropoffStep({ draft, update, next, back }: StepProps) {
  const t = useTranslations("site.book.dropoff");
  const [tried, setTried] = useState(false);
  const same = draft.dropoff !== null && draft.dropoff.id === draft.pickup?.id;
  return (
    <StepForm onSubmit={() => (draft.dropoff && !same ? next() : setTried(true))}>
      <StepHeading eyebrow={t("eyebrow")} title={t("title")} body={t("body")} />
      <div className="flex max-w-140 flex-col gap-3">
        <PlacePicker
          value={draft.dropoff}
          onChange={(dropoff) => update({ dropoff })}
          placeholder={t("placeholder")}
          label={t("eyebrow")}
          autoFocus
        />
        {same && <Problem>{t("same")}</Problem>}
        {tried && !draft.dropoff && <Problem>{t("required")}</Problem>}
      </div>
      <StepActions onBack={back} />
    </StepForm>
  );
}

// "yyyy-mm-dd" for the Cairo day `days` from now.
const cairoDay = (days: number) => cairoParts(new Date(Date.now() + days * 86_400_000)).date;

// The first bookable quarter hour on a day: 3 hours from now if that falls today, else 09:00.
const firstTime = (date: string) => {
  const soonest = new Date(Date.now() + BOOKING_LEAD_HOURS * 3_600_000);
  const quarter = 15 * 60_000;
  const rounded = new Date(Math.ceil(soonest.getTime() / quarter) * quarter);
  const parts = cairoParts(rounded);
  if (parts.date > date) return null;
  return parts.date === date && parts.time > "09:00" ? parts.time : "09:00";
};

function WhenFields({
  date,
  time,
  onChange,
  problem,
  shortcuts = true,
  labels,
}: {
  date: string | null;
  time: string | null;
  onChange: (value: { date: string; time: string }) => void;
  problem: PickupProblem | null;
  shortcuts?: boolean;
  labels: { date: string; time: string };
}) {
  const t = useTranslations("site.book.when");
  const format = useSiteFormat();
  const today = cairoDay(0);
  const tomorrow = cairoDay(1);
  const choose = (day: string) => onChange({ date: day, time: time ?? firstTime(day) ?? "09:00" });
  const chips = [
    { day: today, label: t("today") },
    { day: tomorrow, label: t("tomorrow") },
    { day: cairoDay(2), label: format.day(`${cairoDay(2)}T12:00:00Z`) },
  ];

  return (
    <div className="flex flex-col gap-4">
      {shortcuts && (
        <div role="group" aria-label={labels.date} className="flex flex-wrap gap-2">
          {chips.map((chip) => (
            <button
              key={chip.day}
              type="button"
              aria-pressed={date === chip.day}
              onClick={() => choose(chip.day)}
              className={cn(
                "h-9 rounded-full border px-4 text-sm font-medium transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                date === chip.day
                  ? "border-primary bg-primary text-primary-foreground"
                  : "border-input bg-surface text-foreground hover:bg-hover",
              )}
            >
              {chip.label}
            </button>
          ))}
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-[1.4fr_1fr]">
        <Field label={labels.date}>
          <DatePicker
            value={date ?? ""}
            min={today}
            max={cairoDay(BOOKING_HORIZON_DAYS)}
            onChange={(day) => day && choose(day)}
            className="h-12 rounded-xl"
          />
        </Field>
        <Field label={labels.time} hint={t("cairo")}>
          <TimePicker
            value={time ?? ""}
            step={15}
            onChange={(value) => onChange({ date: date ?? today, time: value })}
            aria-invalid={problem !== null && problem !== "missing"}
            className="h-12 rounded-xl"
          />
        </Field>
      </div>
      {problem && problem !== "missing" && <Problem>{t(`problems.${problem}`)}</Problem>}
    </div>
  );
}

export function WhenStep({ draft, update, next, back }: StepProps) {
  const t = useTranslations("site.book.when");
  const [tried, setTried] = useState(false);
  const problem = pickupProblem(pickupInstant(draft.date, draft.time));
  const shown = tried || (draft.date !== null && draft.time !== null) ? problem : null;
  return (
    <StepForm onSubmit={() => (problem ? setTried(true) : next())}>
      <StepHeading eyebrow={t("eyebrow")} title={t("title")} body={t("body")} />
      <div className="flex max-w-140 flex-col gap-3">
        <WhenFields
          date={draft.date}
          time={draft.time}
          onChange={({ date, time }) => update({ date, time })}
          problem={shown}
          labels={{ date: t("date"), time: t("time") }}
        />
        {tried && problem === "missing" && <Problem>{t("problems.missing")}</Problem>}
        <p className="flex items-center gap-2 text-sm text-muted">
          <IconInfoCircle aria-hidden className="size-4 shrink-0" stroke={1.75} />
          {t("rule", { hours: BOOKING_LEAD_HOURS, days: BOOKING_HORIZON_DAYS })}
        </p>
      </div>
      <StepActions onBack={back} />
    </StepForm>
  );
}

const biggest = carCapacity.VAN;

export function PassengersStep({ draft, update, next, back }: StepProps) {
  const t = useTranslations("site.book.passengers");
  const whatsapp = useWhatsApp();
  return (
    <StepForm onSubmit={next}>
      <StepHeading eyebrow={t("eyebrow")} title={t("title")} body={t("body")} />
      <div className="flex max-w-140 flex-col gap-3">
        <CounterCard>
          <CounterRow
            icon={IconUsers}
            label={t("label")}
            hint={t("hint")}
            value={draft.passengers}
            min={1}
            max={biggest.passengers}
            onChange={(passengers) => update({ passengers })}
          />
        </CounterCard>
        <p className="flex items-center gap-2 text-sm text-muted">
          <IconInfoCircle aria-hidden className="size-4 shrink-0" stroke={1.75} />
          {t(whatsapp ? "group" : "groupPlain", { count: biggest.passengers })}
        </p>
      </div>
      <StepActions onBack={back} />
    </StepForm>
  );
}

export function LuggageStep({ draft, update, next, back }: StepProps) {
  const t = useTranslations("site.book.luggage");
  return (
    <StepForm onSubmit={next}>
      <StepHeading eyebrow={t("eyebrow")} title={t("title")} body={t("body")} />
      <div className="max-w-140">
        <CounterCard>
          <CounterRow
            icon={IconLuggage}
            label={t("large")}
            hint={t("largeHint")}
            value={draft.largeLuggage}
            max={biggest.largeLuggage}
            onChange={(largeLuggage) => update({ largeLuggage })}
          />
          <CounterRow
            icon={IconBriefcase}
            label={t("medium")}
            hint={t("mediumHint")}
            value={draft.mediumLuggage}
            max={biggest.mediumLuggage}
            onChange={(mediumLuggage) => update({ mediumLuggage })}
          />
          <CounterRow
            icon={IconBackpack}
            label={t("small")}
            hint={t("smallHint")}
            value={draft.smallLuggage}
            max={biggest.smallLuggage}
            onChange={(smallLuggage) => update({ smallLuggage })}
          />
        </CounterCard>
      </div>
      <StepActions onBack={back} />
    </StepForm>
  );
}

export function TripStep({ draft, update, next, back }: StepProps) {
  const t = useTranslations("site.book.trip");
  const when = useTranslations("site.book.when");
  const [tried, setTried] = useState(false);
  const outbound = pickupInstant(draft.date, draft.time);
  const returnProblem = draft.withReturn
    ? pickupProblem(pickupInstant(draft.returnDate, draft.returnTime), outbound)
    : null;
  const problem = draft.withReturn === null ? "choose" : returnProblem;

  return (
    <StepForm onSubmit={() => (problem ? setTried(true) : next())}>
      <StepHeading eyebrow={t("eyebrow")} title={t("title")} body={t("body")} />
      <div className="flex max-w-140 flex-col gap-3" role="radiogroup" aria-label={t("eyebrow")}>
        <OptionCard
          icon={IconArrowRight}
          title={t("oneWay")}
          description={t("oneWayHint")}
          selected={draft.withReturn === false}
          onSelect={() => update({ withReturn: false, returnDate: null, returnTime: null })}
        />
        <OptionCard
          icon={IconRepeat}
          title={t("return")}
          description={t("returnHint")}
          selected={draft.withReturn === true}
          onSelect={() => update({ withReturn: true })}
        />
        {draft.withReturn && (
          <div className="mt-2 rounded-2xl border border-border bg-surface p-4 md:p-5">
            <WhenFields
              date={draft.returnDate}
              time={draft.returnTime}
              shortcuts={false}
              onChange={({ date, time }) => update({ returnDate: date, returnTime: time })}
              problem={tried || (draft.returnDate && draft.returnTime) ? returnProblem : null}
              labels={{ date: t("returnDate"), time: t("returnTime") }}
            />
            {tried && returnProblem === "missing" && (
              <div className="mt-3">
                <Problem>{when("problems.missingReturn")}</Problem>
              </div>
            )}
          </div>
        )}
        {tried && problem === "choose" && <Problem>{t("required")}</Problem>}
      </div>
      <StepActions onBack={back} />
    </StepForm>
  );
}
