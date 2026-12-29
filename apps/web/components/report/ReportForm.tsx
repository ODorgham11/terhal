"use client";

import { useEffect, useId, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "motion/react";
import { IconPlus, IconTrash } from "@tabler/icons-react";
import {
  EXTRA_STOPS_MAX,
  STAFF_ONLY_EXPENSES,
  SubmitReport,
  WAITING_INCLUDED_MINUTES,
  expenseTypes,
  type DriverTrip,
  type ExpenseType,
  type TripReport,
} from "@terhal/contracts";
import { ConfirmDialog } from "@/components/staff/ConfirmDialog";
import { cairoInstant, cairoParts } from "@/components/staff/booking/cairo";
import { Stepper } from "@/components/staff/booking/Stepper";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { DatePicker, TimePicker } from "@/components/ui/DatePicker";
import { Field } from "@/components/ui/Field";
import { Input } from "@/components/ui/Input";
import { MoneyInput } from "@/components/ui/MoneyInput";
import { fade } from "@/components/ui/Motion";
import { Select } from "@/components/ui/Select";
import { Textarea } from "@/components/ui/Textarea";
import { WholeNumberInput } from "@/components/ui/WholeNumberInput";
import { toast } from "@/components/ui/Toast";
import { call, isApiError, siteApi, useErrorMessage } from "@/lib/api";
import { cn } from "@/lib/cn";
import { reportKey } from "./keys";

// The driver's report: every field the API requires (SubmitReport), checked against the same schema before it's sent.
// The draft lives in this phone's storage until it's sent (D3 a: the API only takes the finished report).

export type When = { date: string; time: string };
export type Stop = {
  key: string;
  address: string;
  // A stop sent as a pin (staff see it as its coordinates); typing an address replaces it.
  pin?: { latitude: number; longitude: number };
  startedAt: When;
  endedAt: When;
  notes: string;
};
export type Expense = { key: string; type: ExpenseType | ""; amount: string; notes: string };
type Draft = {
  startedAt: When;
  vehiclePickup: string;
  startMileage: string;
  pickupAt: When;
  dropoffAt: When;
  endedAt: When;
  vehicleDropoff: string;
  endMileage: string;
  cashCollected: string;
  // The driver's extras (docs/decisions.md, Extras): pickup points made beyond the first, starting from the booked
  // count, and the time spent waiting, as hours and minutes.
  extraStops: number;
  waitingHours: string;
  waitingMinutes: string;
  stops: Stop[];
  expenses: Expense[];
};

// The waiting time in minutes, from what's typed: blank is none, and anything that isn't a whole number is NaN, so
// the schema names it.
export const waitingOf = (hours: string, minutes: string) => {
  const part = (value: string) =>
    value.trim() === "" ? 0 : /^\d+$/.test(value.trim()) ? Number(value) : Number.NaN;
  return part(hours) * 60 + part(minutes);
};

export const waitingParts = (minutes: number) =>
  minutes === 0
    ? { waitingHours: "", waitingMinutes: "" }
    : { waitingHours: String(Math.floor(minutes / 60)), waitingMinutes: String(minutes % 60) };

export const driverExpenses = expenseTypes.filter((type) => !STAFF_ONLY_EXPENSES.includes(type));

export const whenOf = (iso: string | null, fallbackDate: string): When =>
  iso ? cairoParts(new Date(iso)) : { date: fallbackDate, time: "" };

export const instant = (when: When) => cairoInstant(when.date, when.time)?.toISOString() ?? "";

// A blank report for a trip, its days set to the pickup's and the times the trip was started and ended filled in.
export const freshDraft = (trip: {
  pickupDate: string;
  startedAt?: string | null;
  endedAt?: string | null;
  extraStops?: number;
}): Draft => {
  const day = cairoParts(new Date(trip.pickupDate)).date;
  return {
    startedAt: whenOf(trip.startedAt ?? null, day),
    vehiclePickup: "",
    startMileage: "",
    pickupAt: { date: day, time: "" },
    dropoffAt: { date: day, time: "" },
    endedAt: whenOf(trip.endedAt ?? null, day),
    vehicleDropoff: "",
    endMileage: "",
    cashCollected: "",
    extraStops: trip.extraStops ?? 0,
    waitingHours: "",
    waitingMinutes: "",
    stops: [],
    expenses: [],
  };
};

export const storageKey = (token: string) => `terhal.report.${token.slice(0, 16)}`;

const loadDraft = (key: string): Draft | null => {
  try {
    const saved = window.localStorage.getItem(key);
    return saved ? (JSON.parse(saved) as Draft) : null;
  } catch {
    return null;
  }
};

// What the API takes, built from the draft. Empty answers stay empty, so the schema names them.
const payloadOf = (draft: Draft) => ({
  startedAt: instant(draft.startedAt),
  vehiclePickup: draft.vehiclePickup,
  startMileage: draft.startMileage === "" ? Number.NaN : Number(draft.startMileage),
  pickupAt: instant(draft.pickupAt),
  dropoffAt: instant(draft.dropoffAt),
  vehicleDropoff: draft.vehicleDropoff,
  endedAt: instant(draft.endedAt),
  endMileage: draft.endMileage === "" ? Number.NaN : Number(draft.endMileage),
  // Nothing entered means nothing collected.
  cashCollected: draft.cashCollected.trim() || "0",
  // A draft kept on the phone from before extras existed has none: the booked count then stands.
  extraStops: draft.extraStops ?? null,
  waitingMinutes: waitingOf(draft.waitingHours ?? "", draft.waitingMinutes ?? ""),
  stops: stopsPayload(draft.stops),
  expenses: expensesPayload(draft.expenses),
});

export const stopsPayload = (stops: Stop[]) =>
  stops.map((stop) => ({
    ...(stop.pin && stop.address.trim() === "" ? stop.pin : { address: stop.address }),
    startedAt: instant(stop.startedAt),
    endedAt: instant(stop.endedAt),
    ...(stop.notes.trim() && { notes: stop.notes }),
  }));

export const expensesPayload = (expenses: Expense[]) =>
  expenses.map((expense) => ({
    type: expense.type,
    amount: expense.amount,
    ...(expense.notes.trim() && { notes: expense.notes }),
  }));

export type ErrorKey =
  | "required"
  | "number"
  | "amount"
  | "mileage"
  | "afterCarTaken"
  | "afterPickup"
  | "afterDropoff"
  | "stopWithinTrip"
  | "stopSequence"
  | "stopEnd"
  | "afterPreviousTrip"
  | "afterLastDropoff"
  | "mileageBefore"
  | "sharedType"
  | "invalid";

// Which step each time has to come after, in the form's words.
const ORDER: Record<string, ErrorKey> = {
  pickupAt: "afterCarTaken",
  dropoffAt: "afterPickup",
  endedAt: "afterDropoff",
};
const STOP_RULES = new Set<string>(["stopWithinTrip", "stopSequence", "stopEnd"]);
const RULES = new Set<string>([...STOP_RULES, "afterPreviousTrip", "sharedType"]);
export type Errors = Record<string, ErrorKey>;

const MILEAGE = new Set(["startMileage", "endMileage", "dropoffMileage"]);

// Each problem the schema finds, as a key for the field's message: the API's messages are English and for logs.
// `order` and `mileage` name the message for a field out of order or an odometer reading that went back.
export const errorsFrom = (
  result: { success: true } | { success: false; error: { issues: readonly IssueLike[] } },
  payload: Record<string, unknown>,
  {
    order = ORDER,
    mileage = "mileage",
  }: { order?: Record<string, ErrorKey>; mileage?: ErrorKey } = {},
): Errors => {
  if (result.success) return {};
  const errors: Errors = {};
  for (const issue of result.error.issues) {
    const path = issue.path.join(".");
    if (errors[path]) continue;
    const value = issue.path.reduce<unknown>(
      (at, part) => (at as Record<string | number, unknown> | undefined)?.[part as string],
      payload,
    );
    const empty = value === "" || (typeof value === "number" && Number.isNaN(value));
    const field = String(issue.path.at(-1));
    const rule = issue.code === "custom" ? String(issue.params?.rule ?? "") : "";
    errors[path] = empty
      ? "required"
      : issue.code === "custom"
        ? RULES.has(rule)
          ? (rule as ErrorKey)
          : MILEAGE.has(field)
            ? mileage
            : (order[field] ?? "invalid")
        : MILEAGE.has(field)
          ? "number"
          : field === "cashCollected" || field === "amount"
            ? "amount"
            : "invalid";
  }
  return errors;
};

type IssueLike = {
  path: readonly PropertyKey[];
  code: string;
  params?: Record<string, unknown>;
};

const errorsOf = (draft: Draft): Errors => {
  const payload = payloadOf(draft);
  return errorsFrom(SubmitReport.safeParse(payload), payload);
};

// Where a report is filled in: the driver's page (a card with its own button, sent after a confirmation, the draft
// kept on the phone), or a staff drawer (a bare form its footer submits, nothing kept).
export type Surface = { kind: "driver"; storage: string } | { kind: "staff"; formId: string };

// Checking and sending a report, the same for a trip's and a run's: problems show once a send is tried, the API's own
// field problems are kept until the next change, and anything else is shown (staff) or left to the confirmation
// (driver).
export function useReportSubmit({
  surface,
  problems,
  send,
}: {
  surface: Surface;
  problems: () => Errors;
  send: () => Promise<void>;
}) {
  const errorMessage = useErrorMessage();
  const [tried, setTried] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [serverErrors, setServerErrors] = useState<Errors>({});
  const [failure, setFailure] = useState<string | null>(null);
  const frameId = useId();
  const errors = tried ? { ...problems(), ...serverErrors } : {};

  const attempt = async () => {
    try {
      await send();
    } catch (error) {
      if (isApiError(error) && error.code === "VALIDATION_FAILED") {
        setServerErrors(Object.fromEntries(error.errors.map((issue) => [issue.path, "invalid"])));
        setConfirming(false);
        return;
      }
      throw error;
    }
  };

  const review = () => {
    setTried(true);
    setFailure(null);
    if (Object.keys(problems()).length > 0) {
      document.getElementById(frameId)?.scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }
    if (surface.kind === "driver") {
      setConfirming(true);
      return;
    }
    attempt().catch((error: unknown) => setFailure(errorMessage(error)));
  };

  return {
    errors,
    frameId,
    review,
    attempt,
    confirming,
    setConfirming,
    failure,
    // After any change: the API's problems were about what was there before.
    changed: () => {
      setServerErrors({});
      setFailure(null);
    },
  };
}

// The report's frame on either surface: the title, the problems, the fields, then the driver's button and confirmation.
export function ReportFrame({
  surface,
  submit,
  title,
  description,
  confirmBody,
  children,
}: {
  surface: Surface;
  submit: ReturnType<typeof useReportSubmit>;
  title: string;
  description: string;
  confirmBody: string;
  children: ReactNode;
}) {
  const t = useTranslations("report.form");
  const hasErrors = Object.keys(submit.errors).length > 0;
  const alerts = (
    <AnimatePresence initial={false}>
      {hasErrors && (
        <motion.div key="fix" {...fade}>
          <Alert tone="danger" title={t("fix")} />
        </motion.div>
      )}
      {submit.failure && (
        <motion.div key="failure" {...fade}>
          <Alert tone="danger" title={submit.failure} />
        </motion.div>
      )}
    </AnimatePresence>
  );

  if (surface.kind === "staff") {
    return (
      <form
        id={surface.formId}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          submit.review();
        }}
        className="flex flex-col gap-5"
      >
        <div id={submit.frameId} className="flex flex-col gap-3 empty:hidden">
          {alerts}
        </div>
        {children}
      </form>
    );
  }

  return (
    <section
      id={submit.frameId}
      className="flex scroll-mt-20 flex-col gap-5 rounded-2xl border border-border bg-white p-5 shadow-xs"
    >
      <div className="flex flex-col gap-0.5">
        <h2 className="text-lg leading-6 font-semibold text-foreground">{title}</h2>
        <p className="text-sm text-muted">{description}</p>
      </div>
      {alerts}
      {children}
      <Button size="lg" onClick={submit.review}>
        {t("submit")}
      </Button>
      <ConfirmDialog
        open={submit.confirming}
        onOpenChange={submit.setConfirming}
        title={t("confirmTitle")}
        description={confirmBody}
        confirmLabel={t("submit")}
        onConfirm={submit.attempt}
      />
    </section>
  );
}

// A trip's report as sent, as a draft to correct.
export const draftFromReport = (report: TripReport, bookedStops = 0): Draft => ({
  startedAt: whenOf(report.startedAt, ""),
  vehiclePickup: report.vehiclePickup,
  startMileage: String(report.startMileage),
  pickupAt: whenOf(report.pickupAt, ""),
  dropoffAt: whenOf(report.dropoffAt, ""),
  endedAt: whenOf(report.endedAt, ""),
  vehicleDropoff: report.vehicleDropoff,
  endMileage: String(report.endMileage),
  cashCollected: Number(report.cashCollected) === 0 ? "" : report.cashCollected,
  extraStops: report.extraStops ?? bookedStops,
  ...waitingParts(report.waitingMinutes),
  stops: report.stops.map(stopFromReport),
  expenses: report.expenses.map(expenseFromReport),
});

export const stopFromReport = (stop: TripReport["stops"][number]): Stop => ({
  key: stop.id,
  address: stop.address ?? "",
  ...(stop.latitude !== null &&
    stop.longitude !== null && { pin: { latitude: stop.latitude, longitude: stop.longitude } }),
  startedAt: whenOf(stop.startedAt, ""),
  endedAt: whenOf(stop.endedAt, ""),
  notes: stop.notes ?? "",
});

export const expenseFromReport = (expense: {
  id: string;
  type: ExpenseType;
  amount: string;
  notes: string | null;
}): Expense => ({
  key: expense.id,
  type: expense.type,
  amount: expense.amount,
  notes: expense.notes ?? "",
});

// A trip's report, on the driver's page or in a staff drawer. `initial` is the draft to start from; `send` sends the
// checked report.
export function ReportEditor({
  surface,
  initial,
  types = driverExpenses,
  feeHint = false,
  send,
}: {
  surface: Surface;
  initial: () => Draft;
  types?: readonly ExpenseType[];
  // Remind staff of the driver's fee while no line has it.
  feeHint?: boolean;
  send: (report: SubmitReport) => Promise<void>;
}) {
  const t = useTranslations("report.form");
  const [draft, setDraft] = useState<Draft>(() =>
    surface.kind === "driver" ? (loadDraft(surface.storage) ?? initial()) : initial(),
  );
  const submit = useReportSubmit({
    surface,
    problems: () => errorsOf(draft),
    send: async () => {
      await send(SubmitReport.parse(payloadOf(draft)));
      if (surface.kind === "driver") window.localStorage.removeItem(surface.storage);
    },
  });
  const message = (path: string) =>
    submit.errors[path] ? t(`errors.${submit.errors[path]}`) : undefined;

  // On the driver's phone, kept as it's typed, so a dropped signal or a closed tab loses nothing.
  const storage = surface.kind === "driver" ? surface.storage : null;
  useEffect(() => {
    if (!storage) return;
    try {
      window.localStorage.setItem(storage, JSON.stringify(draft));
    } catch {
      // Private browsing: the draft just isn't kept.
    }
  }, [draft, storage]);

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => {
    setDraft((current) => ({ ...current, [key]: value }));
    submit.changed();
  };

  return (
    <ReportFrame
      surface={surface}
      submit={submit}
      title={t("title")}
      description={t("description")}
      confirmBody={t("confirmBody")}
    >
      <Group title={t("vehicleOut")}>
        <WhenField
          label={t("startedAt")}
          value={draft.startedAt}
          onChange={(value) => set("startedAt", value)}
          error={message("startedAt")}
        />
        <Field label={t("vehiclePickup")} error={message("vehiclePickup")}>
          <Input
            value={draft.vehiclePickup}
            onChange={(event) => set("vehiclePickup", event.target.value)}
          />
        </Field>
        <Field label={t("startMileage")} error={message("startMileage")}>
          <WholeNumberInput
            value={draft.startMileage}
            onChange={(event) => set("startMileage", event.target.value)}
            endAdornment={<span className="pe-2 text-xs font-medium">{t("km")}</span>}
          />
        </Field>
      </Group>

      <Group title={t("theTrip")}>
        <WhenField
          label={t("pickupAt")}
          value={draft.pickupAt}
          onChange={(value) => set("pickupAt", value)}
          error={message("pickupAt")}
          min={draft.startedAt.date}
        />
        <StopsField
          stops={draft.stops}
          onChange={(stops) => set("stops", stops)}
          pickupAt={draft.pickupAt}
          message={message}
        />
        <WhenField
          label={t("dropoffAt")}
          value={draft.dropoffAt}
          onChange={(value) => set("dropoffAt", value)}
          error={message("dropoffAt")}
          min={(draft.stops.at(-1)?.endedAt ?? draft.pickupAt).date}
        />
      </Group>

      <Group title={t("vehicleBack")}>
        <WhenField
          label={t("endedAt")}
          value={draft.endedAt}
          onChange={(value) => set("endedAt", value)}
          error={message("endedAt")}
          min={draft.dropoffAt.date}
        />
        <Field label={t("vehicleDropoff")} error={message("vehicleDropoff")}>
          <Input
            value={draft.vehicleDropoff}
            onChange={(event) => set("vehicleDropoff", event.target.value)}
          />
        </Field>
        <Field label={t("endMileage")} error={message("endMileage")}>
          <WholeNumberInput
            value={draft.endMileage}
            onChange={(event) => set("endMileage", event.target.value)}
            endAdornment={<span className="pe-2 text-xs font-medium">{t("km")}</span>}
          />
        </Field>
      </Group>

      <Group title={t("extras")}>
        <ExtrasFields
          extraStops={draft.extraStops ?? 0}
          onExtraStops={(value) => set("extraStops", value)}
          hours={draft.waitingHours ?? ""}
          minutes={draft.waitingMinutes ?? ""}
          onHours={(value) => set("waitingHours", value)}
          onMinutes={(value) => set("waitingMinutes", value)}
          error={message("waitingMinutes")}
        />
      </Group>

      <Group title={t("money")}>
        <Field label={t("cashCollected")} optional error={message("cashCollected")}>
          <MoneyInput
            placeholder="0"
            value={draft.cashCollected}
            onChange={(event) => set("cashCollected", event.target.value)}
          />
        </Field>
        <ExpensesField
          types={types}
          expenses={draft.expenses}
          onChange={(expenses) => set("expenses", expenses)}
          message={message}
        />
        {feeHint && !draft.expenses.some((expense) => expense.type === "DRIVER_FEE") && (
          <p className="text-sm text-muted">{t("noFee")}</p>
        )}
      </Group>
    </ReportFrame>
  );
}

// The driver's own report, from the link.
export function ReportForm({ trip, token }: { trip: DriverTrip; token: string }) {
  const t = useTranslations("report.form");
  const client = useQueryClient();
  return (
    <ReportEditor
      surface={{ kind: "driver", storage: storageKey(token) }}
      initial={() => freshDraft(trip)}
      send={async (report) => {
        const sent = await call(
          siteApi.driver.report.$put({ header: { "report-token": token }, json: report }),
        );
        client.setQueryData(reportKey(token), sent);
        toast.success(t("submit"));
      }}
    />
  );
}

// The driver's extras for one trip: the pickup points made beyond the first, and how long they waited.
export function ExtrasFields({
  extraStops,
  onExtraStops,
  hours,
  minutes,
  onHours,
  onMinutes,
  error,
}: {
  extraStops: number;
  onExtraStops: (value: number) => void;
  hours: string;
  minutes: string;
  onHours: (value: string) => void;
  onMinutes: (value: string) => void;
  error?: string;
}) {
  const t = useTranslations("report.form");
  return (
    <>
      <div className="flex flex-col gap-1.5">
        <Stepper
          label={t("extraStops")}
          value={extraStops}
          onChange={onExtraStops}
          max={EXTRA_STOPS_MAX}
        />
        <p className="text-xs text-muted">{t("extraStopsHint")}</p>
      </div>
      <Field
        label={t("waiting")}
        optional
        error={error}
        hint={t("waitingHint", { hours: WAITING_INCLUDED_MINUTES / 60 })}
      >
        <div className="grid grid-cols-2 gap-3">
          <WholeNumberInput
            aria-label={t("waitingHours")}
            placeholder="0"
            value={hours}
            onChange={(event) => onHours(event.target.value)}
            endAdornment={<span className="pe-2 text-xs font-medium">{t("hoursShort")}</span>}
          />
          <WholeNumberInput
            aria-label={t("waitingMinutes")}
            placeholder="0"
            value={minutes}
            onChange={(event) => onMinutes(event.target.value)}
            endAdornment={<span className="pe-2 text-xs font-medium">{t("minutesShort")}</span>}
          />
        </div>
      </Field>
    </>
  );
}

export function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <fieldset className="flex flex-col gap-4 border-t border-border pt-5">
      <legend className="float-start mb-4 w-full text-[0.9375rem] font-semibold text-foreground">
        {title}
      </legend>
      {children}
    </fieldset>
  );
}

// An instant on Cairo time: the day from the calendar, the time from the phone's own picker.
export function WhenField({
  label,
  value,
  onChange,
  error,
  min,
}: {
  label: string;
  value: When;
  onChange: (value: When) => void;
  error?: string;
  // The day of the step before: nothing earlier is offered.
  min?: string;
}) {
  const t = useTranslations("report.form");
  const timeId = useId();
  return (
    <Field label={label} error={error}>
      <div className="grid grid-cols-[minmax(0,1fr)_8.5rem] gap-2">
        <DatePicker
          value={value.date}
          onChange={(date) => onChange({ ...value, date })}
          min={min || undefined}
          aria-label={`${label}, ${t("date")}`}
        />
        <TimePicker
          id={timeId}
          value={value.time}
          onChange={(time) => onChange({ ...value, time })}
          aria-label={`${label}, ${t("time")}`}
          aria-invalid={error ? true : undefined}
        />
      </div>
    </Field>
  );
}

// Opening and closing in two layers: the outer one only changes height (and clips), the inner one fades and settles
// into place. Moving the clipping box itself is what made it judder. In: the space opens, the content fades in as it
// does. Out: the content fades first, then the space closes after it.
const curve = [0.32, 0.72, 0, 1] as const;
const grow = {
  initial: { height: 0 },
  animate: { height: "auto", transition: { duration: 0.36, ease: curve } },
  exit: { height: 0, transition: { duration: 0.32, delay: 0.06, ease: curve } },
} as const;
const settle = {
  initial: { opacity: 0, y: -8, scale: 0.98 },
  animate: {
    opacity: 1,
    y: 0,
    scale: 1,
    transition: { duration: 0.36, delay: 0.04, ease: curve },
  },
  exit: { opacity: 0, y: -4, scale: 0.98, transition: { duration: 0.16, ease: "easeIn" } },
} as const;

// A list the driver adds to and removes from, each item easing in and out.
function Repeated<Item extends { key: string }>({
  title,
  addLabel,
  items,
  onAdd,
  onRemove,
  label,
  render,
}: {
  title: string;
  addLabel: string;
  items: Item[];
  onAdd: () => void;
  onRemove: (key: string) => void;
  label: (index: number) => string;
  render: (item: Item, index: number) => ReactNode;
}) {
  const t = useTranslations("report.form");
  // No flex gap between the items: each carries its own space below (pb-3) inside the height that animates, so the
  // space grows and shrinks with it instead of jumping in first.
  return (
    <div className="flex flex-col">
      <span className="pb-3 text-sm font-medium text-foreground">{title}</span>
      <AnimatePresence initial={false}>
        {items.map((item, index) => (
          <motion.div key={item.key} {...grow} className="overflow-hidden">
            <motion.div
              {...settle}
              className="mb-3 flex origin-top flex-col gap-4 rounded-xl border border-border bg-surface-muted/40 p-4"
            >
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold text-foreground">{label(index)}</span>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => onRemove(item.key)}
                  className="-me-2 text-muted hover:text-danger"
                >
                  <IconTrash aria-hidden className="size-4" stroke={1.75} />
                  {t("remove")}
                </Button>
              </div>
              {render(item, index)}
            </motion.div>
          </motion.div>
        ))}
      </AnimatePresence>
      <Button variant="secondary" onClick={onAdd} className="self-start">
        <IconPlus aria-hidden className="size-4.5" stroke={1.75} />
        {addLabel}
      </Button>
    </div>
  );
}

// The stops on the way between the pickup and the drop-off. `path` is where they sit in the report, for its messages.
export function StopsField({
  stops,
  onChange,
  pickupAt,
  message,
  path = "stops",
}: {
  stops: Stop[];
  onChange: (stops: Stop[]) => void;
  pickupAt: When;
  message: (path: string) => string | undefined;
  path?: string;
}) {
  const t = useTranslations("report.form");
  return (
    <Repeated
      title={t("stops")}
      addLabel={t("addStop")}
      items={stops}
      onAdd={() =>
        onChange([
          ...stops,
          {
            key: crypto.randomUUID(),
            address: "",
            startedAt: { date: (stops.at(-1)?.endedAt ?? pickupAt).date, time: "" },
            endedAt: { date: (stops.at(-1)?.endedAt ?? pickupAt).date, time: "" },
            notes: "",
          },
        ])
      }
      onRemove={(key) => onChange(stops.filter((stop) => stop.key !== key))}
      label={(index) => t("stop", { number: index + 1 })}
      render={(stop, index) => {
        const update = (change: Partial<Stop>) =>
          onChange(stops.map((item) => (item.key === stop.key ? { ...item, ...change } : item)));
        return (
          <>
            <Field label={t("stopAddress")} error={message(`${path}.${index}.address`)}>
              <Input
                value={stop.address}
                onChange={(event) => update({ address: event.target.value })}
              />
            </Field>
            <WhenField
              label={t("stopFrom")}
              value={stop.startedAt}
              onChange={(startedAt) => update({ startedAt })}
              error={message(`${path}.${index}.startedAt`)}
              min={(stops[index - 1]?.endedAt ?? pickupAt).date}
            />
            <WhenField
              label={t("stopTo")}
              value={stop.endedAt}
              onChange={(endedAt) => update({ endedAt })}
              error={message(`${path}.${index}.endedAt`)}
              min={stop.startedAt.date}
            />
            <NoteField value={stop.notes} onChange={(notes) => update({ notes })} />
          </>
        );
      }}
    />
  );
}

// The expenses paid, of the `types` offered. `path` is where they sit in the report, for its messages.
export function ExpensesField({
  expenses,
  onChange,
  message,
  title,
  types: offered = driverExpenses,
  path = "expenses",
}: {
  expenses: Expense[];
  onChange: (expenses: Expense[]) => void;
  message: (path: string) => string | undefined;
  title?: string;
  types?: readonly ExpenseType[];
  path?: string;
}) {
  const t = useTranslations("report.form");
  const types = useTranslations("staff.trips.detail.report.expenseTypes");
  return (
    <Repeated
      title={title ?? t("expenses")}
      addLabel={t("addExpense")}
      items={expenses}
      onAdd={() =>
        onChange([...expenses, { key: crypto.randomUUID(), type: "", amount: "", notes: "" }])
      }
      onRemove={(key) => onChange(expenses.filter((expense) => expense.key !== key))}
      label={(index) => t("expense", { number: index + 1 })}
      render={(expense, index) => {
        const update = (change: Partial<Expense>) =>
          onChange(
            expenses.map((item) => (item.key === expense.key ? { ...item, ...change } : item)),
          );
        return (
          <>
            <div className="grid grid-cols-2 gap-3">
              <Field label={t("expenseType")} error={message(`${path}.${index}.type`)}>
                <Select
                  value={expense.type}
                  placeholder="–"
                  onChange={(event) => update({ type: event.target.value as ExpenseType })}
                >
                  {offered.map((type) => (
                    <option key={type} value={type}>
                      {types(type)}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label={t("amount")} error={message(`${path}.${index}.amount`)}>
                <MoneyInput
                  value={expense.amount}
                  onChange={(event) => update({ amount: event.target.value })}
                />
              </Field>
            </div>
            <NoteField value={expense.notes} onChange={(notes) => update({ notes })} />
          </>
        );
      }}
    />
  );
}

// A note is optional, so it stays a link until it's wanted. "Add a note" opens the box above it and turns into
// "Cancel", which closes the box and drops what was in it.
function NoteField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const t = useTranslations("report.form");
  const id = useId();
  const [open, setOpen] = useState(value !== "");
  const toggle = () => {
    if (open) onChange("");
    setOpen(!open);
  };
  return (
    <div className="flex flex-col">
      <AnimatePresence initial={false}>
        {open && (
          <motion.div key="note" {...grow} className="overflow-hidden">
            <motion.div {...settle} className="flex origin-top flex-col gap-1.5 pb-2">
              <label htmlFor={id} className="text-sm font-medium text-foreground">
                {t("notes")}
              </label>
              <Textarea
                id={id}
                rows={2}
                autoFocus
                value={value}
                onChange={(event) => onChange(event.target.value)}
              />
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
      <button
        type="button"
        onClick={toggle}
        aria-expanded={open}
        className={cn(
          "inline-flex items-center gap-1 self-start rounded-md text-sm font-medium transition-colors duration-200 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
          open ? "text-muted hover:text-foreground" : "text-primary hover:text-primary-hover",
        )}
      >
        <AnimatePresence initial={false} mode="popLayout">
          <motion.span
            key={open ? "cancel" : "add"}
            {...fade}
            className="inline-flex items-center gap-1"
          >
            {open ? (
              t("cancelNote")
            ) : (
              <>
                <IconPlus aria-hidden className="size-4" stroke={2} />
                {t("addNote")}
              </>
            )}
          </motion.span>
        </AnimatePresence>
      </button>
    </div>
  );
}
