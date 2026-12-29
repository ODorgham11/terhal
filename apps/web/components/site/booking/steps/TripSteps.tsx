"use client";

import { useWhatsApp } from "@/components/providers/Prelaunch";
import { DirectionalIcon } from "@/components/DirectionalIcon";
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
import {
  pickupInstant,
  pickupProblem,
  returnFrom,
  returnProblem as problemOfReturn,
  type PickupProblem,
} from "../quote";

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

const QUARTER = 15 * 60_000;

// The window a pickup can be booked in, as Cairo dates and times: from the first quarter hour at least the lead time
// away (and, for a return, once the car could have arrived) to the last one inside the horizon. Worked out on every render,
// so a page left open moves with the clock.
function bookingWindow(from?: Date | null) {
  const now = Date.now();
  let soonest = Math.ceil((now + BOOKING_LEAD_HOURS * 3_600_000) / QUARTER) * QUARTER;
  if (from) soonest = Math.max(soonest, from.getTime());
  const latest = Math.floor((now + BOOKING_HORIZON_DAYS * 86_400_000) / QUARTER) * QUARTER;
  return { soonest: cairoParts(new Date(soonest)), latest: cairoParts(new Date(latest)) };
}

type Window = ReturnType<typeof bookingWindow>;

// A time for `day` inside the window: the one already chosen when it still works there, else the first that does
// (the soonest slot on the first day, 09:00 on a later one), pulled back on the last day.
function timeFor(day: string, time: string | null, { soonest, latest }: Window) {
  let next = time ?? "09:00";
  if (day === soonest.date && next < soonest.time) next = soonest.time;
  if (day === latest.date && next > latest.time) next = latest.time;
  return next;
}

function WhenFields({
  date,
  time,
  onChange,
  problem,
  shortcuts = true,
  from,
  labels,
}: {
  date: string | null;
  time: string | null;
  onChange: (value: { date: string; time: string }) => void;
  problem: PickupProblem | null;
  shortcuts?: boolean;
  // A return: the first time it can start.
  from?: Date | null;
  labels: { date: string; time: string };
}) {
  const t = useTranslations("site.book.when");
  const format = useSiteFormat();
  const bounds = bookingWindow(from);
  const { soonest, latest } = bounds;
  const choose = (day: string) => onChange({ date: day, time: timeFor(day, time, bounds) });
  // Three days to pick in one tap, from the first one with a slot left: late in the evening "today" has none (nothing
  // is 2 hours away before midnight), so the buttons start from tomorrow.
  const chips = [0, 1, 2, 3]
    .map((days) => ({ days, day: cairoDay(days) }))
    .filter(({ day }) => day >= soonest.date && day <= latest.date)
    .slice(0, 3)
    .map(({ days, day }) => ({
      day,
      label: days === 0 ? t("today") : days === 1 ? t("tomorrow") : format.day(`${day}T12:00:00Z`),
    }));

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
            min={soonest.date}
            max={latest.date}
            onChange={(day) => day && choose(day)}
            className="h-12 rounded-xl"
          />
        </Field>
        <Field label={labels.time} hint={t("cairo")}>
          <TimePicker
            value={time ?? ""}
            step={15}
            min={(date ?? soonest.date) === soonest.date ? soonest.time : undefined}
            max={date === latest.date ? latest.time : undefined}
            onChange={(value) => onChange({ date: date ?? soonest.date, time: value })}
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

// One way, along the reading direction.
const OneWayIcon = (props: { className?: string; stroke?: number }) => (
  <DirectionalIcon icon={IconArrowRight} {...props} />
);

export function TripStep({ draft, update, next, back }: StepProps) {
  const t = useTranslations("site.book.trip");
  const when = useTranslations("site.book.when");
  const [tried, setTried] = useState(false);
  const format = useSiteFormat();
  const from = returnFrom(draft);
  const returnProblem = draft.withReturn ? problemOfReturn(draft) : null;
  const problem = draft.withReturn === null ? "choose" : returnProblem;

  return (
    <StepForm onSubmit={() => (problem ? setTried(true) : next())}>
      <StepHeading eyebrow={t("eyebrow")} title={t("title")} body={t("body")} />
      <div className="flex max-w-140 flex-col gap-3" role="radiogroup" aria-label={t("eyebrow")}>
        <OptionCard
          icon={OneWayIcon}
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
              from={from}
              onChange={({ date, time }) => update({ returnDate: date, returnTime: time })}
              problem={tried || (draft.returnDate && draft.returnTime) ? returnProblem : null}
              labels={{ date: t("returnDate"), time: t("returnTime") }}
            />
            {tried && returnProblem === "missing" && (
              <div className="mt-3">
                <Problem>{when("problems.missingReturn")}</Problem>
              </div>
            )}
            {from && (
              <p className="mt-3 flex items-center gap-2 text-sm text-muted">
                <IconInfoCircle aria-hidden className="size-4 shrink-0" stroke={1.75} />
                {t("returnFrom", { when: format.when(from) })}
              </p>
            )}
          </div>
        )}
        {tried && problem === "choose" && <Problem>{t("required")}</Problem>}
      </div>
      <StepActions onBack={back} />
    </StepForm>
  );
}
