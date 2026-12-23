"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { useQueryClient } from "@tanstack/react-query";
import {
  RUN_SHARED_EXPENSES,
  SubmitRunReport,
  type DriverTrip,
  type ExpenseType,
  type RunReport,
} from "@terhal/contracts";
import { cairoParts } from "@/components/staff/booking/cairo";
import { useRoute } from "@/components/staff/trips/format";
import { Field } from "@/components/ui/Field";
import { Input } from "@/components/ui/Input";
import { MoneyInput } from "@/components/ui/MoneyInput";
import { WholeNumberInput } from "@/components/ui/WholeNumberInput";
import { toast } from "@/components/ui/Toast";
import { call, siteApi } from "@/lib/api";
import { reportKey } from "./keys";
import {
  ExtrasFields,
  ExpensesField,
  Group,
  ReportFrame,
  StopsField,
  WhenField,
  driverExpenses,
  errorsFrom,
  expenseFromReport,
  expensesPayload,
  instant,
  stopFromReport,
  stopsPayload,
  storageKey,
  useReportSubmit,
  waitingOf,
  waitingParts,
  whenOf,
  type Errors,
  type Expense,
  type Stop,
  type Surface,
  type When,
} from "./ReportForm";

// One report for a run (docs/decisions.md, Runs): the car taken once, each trip's own part (pickup, drop-off and the
// odometer there, cash, stops, its own costs), the costs of the whole outing, and the car brought back once. Checked
// against SubmitRunReport before it's sent; the draft lives on this phone until then, like the single report's.

type TripDraft = {
  code: string;
  pickupAt: When;
  dropoffAt: When;
  dropoffMileage: string;
  cashCollected: string;
  // Null keeps the booked count (a staff correction of a report that left it out).
  extraStops: number | null;
  waitingHours: string;
  waitingMinutes: string;
  stops: Stop[];
  expenses: Expense[];
};
export type RunDraft = {
  startedAt: When;
  vehiclePickup: string;
  startMileage: string;
  trips: TripDraft[];
  sharedExpenses: Expense[];
  vehicleDropoff: string;
  endedAt: When;
  endMileage: string;
};

// A trip of the run as the form needs it: the driver's view or the staff trip page's both have this.
export type RunTrip = {
  code: string;
  pickupDate: string;
  pickup: { nameEn: string; nameAr: string };
  dropoff: { nameEn: string; nameAr: string };
  startedAt?: string | null;
  endedAt?: string | null;
  extraStops?: number;
};

const dayOf = (trip: RunTrip) => cairoParts(new Date(trip.pickupDate)).date;

const freshTrip = (trip: RunTrip): TripDraft => ({
  code: trip.code,
  pickupAt: { date: dayOf(trip), time: "" },
  dropoffAt: { date: dayOf(trip), time: "" },
  dropoffMileage: "",
  cashCollected: "",
  extraStops: trip.extraStops ?? 0,
  waitingHours: "",
  waitingMinutes: "",
  stops: [],
  expenses: [],
});

export const freshRunDraft = (trips: RunTrip[]): RunDraft => {
  const first = trips[0];
  const last = trips.at(-1);
  return {
    startedAt: whenOf(first?.startedAt ?? null, first ? dayOf(first) : ""),
    vehiclePickup: "",
    startMileage: "",
    trips: trips.map(freshTrip),
    sharedExpenses: [],
    vehicleDropoff: "",
    endedAt: whenOf(last?.endedAt ?? null, last ? dayOf(last) : ""),
    endMileage: "",
  };
};

// The run's report as sent, as a draft to correct: each trip's own costs, the shared ones apart.
export const runDraftFromReport = (report: RunReport): RunDraft => ({
  startedAt: whenOf(report.startedAt, ""),
  vehiclePickup: report.vehiclePickup,
  startMileage: String(report.startMileage),
  trips: report.trips.map((part) => ({
    code: part.code,
    pickupAt: whenOf(part.report.pickupAt, ""),
    dropoffAt: whenOf(part.report.dropoffAt, ""),
    dropoffMileage: String(part.dropoffMileage),
    cashCollected: Number(part.report.cashCollected) === 0 ? "" : part.report.cashCollected,
    extraStops: part.report.extraStops,
    ...waitingParts(part.report.waitingMinutes),
    stops: part.report.stops.map(stopFromReport),
    expenses: part.expenses.map(expenseFromReport),
  })),
  sharedExpenses: report.sharedExpenses.map(expenseFromReport),
  vehicleDropoff: report.vehicleDropoff,
  endedAt: whenOf(report.endedAt, ""),
  endMileage: String(report.endMileage),
});

const runStorageKey = (token: string) => `${storageKey(token)}.run`;

const loadDraft = (key: string): RunDraft | null => {
  try {
    const saved = window.localStorage.getItem(key);
    return saved ? (JSON.parse(saved) as RunDraft) : null;
  } catch {
    return null;
  }
};

const whole = (value: string) => (value === "" ? Number.NaN : Number(value));

const payloadOf = (draft: RunDraft) => ({
  startedAt: instant(draft.startedAt),
  vehiclePickup: draft.vehiclePickup,
  startMileage: whole(draft.startMileage),
  trips: draft.trips.map((trip) => ({
    code: trip.code,
    pickupAt: instant(trip.pickupAt),
    dropoffAt: instant(trip.dropoffAt),
    dropoffMileage: whole(trip.dropoffMileage),
    cashCollected: trip.cashCollected.trim() || "0",
    extraStops: trip.extraStops ?? null,
    waitingMinutes: waitingOf(trip.waitingHours ?? "", trip.waitingMinutes ?? ""),
    stops: stopsPayload(trip.stops),
    expenses: expensesPayload(trip.expenses),
  })),
  sharedExpenses: expensesPayload(draft.sharedExpenses),
  vehicleDropoff: draft.vehicleDropoff,
  endedAt: instant(draft.endedAt),
  endMileage: whole(draft.endMileage),
});

const errorsOf = (draft: RunDraft): Errors => {
  const payload = payloadOf(draft);
  return errorsFrom(SubmitRunReport.safeParse(payload), payload, {
    order: { pickupAt: "afterCarTaken", dropoffAt: "afterPickup", endedAt: "afterLastDropoff" },
    mileage: "mileageBefore",
  });
};

// A run's report, on the driver's page or in a staff drawer. `trips` are the run's, in pickup order; `initial` is the
// draft to start from.
export function RunReportEditor({
  surface,
  trips,
  initial,
  types = driverExpenses,
  feeHint = false,
  send,
}: {
  surface: Surface;
  trips: RunTrip[];
  initial: () => RunDraft;
  types?: readonly ExpenseType[];
  // Remind staff of the driver's fee while no trip has it.
  feeHint?: boolean;
  send: (report: SubmitRunReport) => Promise<void>;
}) {
  const t = useTranslations("report.form");
  const r = useTranslations("report.runForm");
  const route = useRoute();
  const [saved, setSaved] = useState<RunDraft>(() =>
    surface.kind === "driver" ? (loadDraft(surface.storage) ?? initial()) : initial(),
  );

  // The run's trips as they are now, in pickup order: a trip added or taken out since the draft was started gets its
  // part added or dropped, and what was typed for the others stays.
  const draft: RunDraft = {
    ...saved,
    trips: trips.map(
      (trip) => saved.trips.find((part) => part.code === trip.code) ?? freshTrip(trip),
    ),
  };
  const submit = useReportSubmit({
    surface,
    problems: () => errorsOf(draft),
    send: async () => {
      await send(SubmitRunReport.parse(payloadOf(draft)));
      if (surface.kind === "driver") window.localStorage.removeItem(surface.storage);
    },
  });
  const message = (path: string) =>
    submit.errors[path] ? t(`errors.${submit.errors[path]}`) : undefined;

  const storage = surface.kind === "driver" ? surface.storage : null;
  useEffect(() => {
    if (!storage) return;
    try {
      window.localStorage.setItem(storage, JSON.stringify(saved));
    } catch {
      // Private browsing: the draft just isn't kept.
    }
  }, [saved, storage]);

  const set = <K extends keyof RunDraft>(key: K, value: RunDraft[K]) => {
    setSaved({ ...draft, [key]: value });
    submit.changed();
  };
  const setTrip = (code: string, change: Partial<TripDraft>) =>
    set(
      "trips",
      draft.trips.map((trip) => (trip.code === code ? { ...trip, ...change } : trip)),
    );

  const lastDropoff = draft.trips.at(-1)?.dropoffAt ?? draft.startedAt;

  return (
    <ReportFrame
      surface={surface}
      submit={submit}
      title={r("title")}
      description={t("description")}
      confirmBody={r("confirmBody", { count: draft.trips.length })}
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

      {draft.trips.map((part, index) => {
        const trip = trips[index];
        const at = `trips.${String(index)}`;
        const before = index === 0 ? draft.startedAt : draft.trips[index - 1]?.dropoffAt;
        return (
          <Group key={part.code} title={trip ? `${part.code} · ${route(trip)}` : part.code}>
            <WhenField
              label={t("pickupAt")}
              value={part.pickupAt}
              onChange={(pickupAt) => setTrip(part.code, { pickupAt })}
              error={message(`${at}.pickupAt`)}
              min={before?.date}
            />
            <StopsField
              stops={part.stops}
              onChange={(stops) => setTrip(part.code, { stops })}
              pickupAt={part.pickupAt}
              message={message}
              path={`${at}.stops`}
            />
            <WhenField
              label={t("dropoffAt")}
              value={part.dropoffAt}
              onChange={(dropoffAt) => setTrip(part.code, { dropoffAt })}
              error={message(`${at}.dropoffAt`)}
              min={(part.stops.at(-1)?.endedAt ?? part.pickupAt).date}
            />
            <Field label={r("dropoffMileage")} error={message(`${at}.dropoffMileage`)}>
              <WholeNumberInput
                value={part.dropoffMileage}
                onChange={(event) => setTrip(part.code, { dropoffMileage: event.target.value })}
                endAdornment={<span className="pe-2 text-xs font-medium">{t("km")}</span>}
              />
            </Field>
            <ExtrasFields
              extraStops={part.extraStops ?? 0}
              onExtraStops={(extraStops) => setTrip(part.code, { extraStops })}
              hours={part.waitingHours ?? ""}
              minutes={part.waitingMinutes ?? ""}
              onHours={(waitingHours) => setTrip(part.code, { waitingHours })}
              onMinutes={(waitingMinutes) => setTrip(part.code, { waitingMinutes })}
              error={message(`${at}.waitingMinutes`)}
            />
            <Field label={t("cashCollected")} optional error={message(`${at}.cashCollected`)}>
              <MoneyInput
                placeholder="0"
                value={part.cashCollected}
                onChange={(event) => setTrip(part.code, { cashCollected: event.target.value })}
              />
            </Field>
            <ExpensesField
              title={r("tripExpenses")}
              types={types}
              expenses={part.expenses}
              onChange={(expenses) => setTrip(part.code, { expenses })}
              message={message}
              path={`${at}.expenses`}
            />
          </Group>
        );
      })}

      {feeHint &&
        !draft.trips.some((part) => part.expenses.some((line) => line.type === "DRIVER_FEE")) && (
          <p className="text-sm text-muted">{r("noFee")}</p>
        )}

      <Group title={r("shared")}>
        <p className="-mt-2 text-sm text-muted">{r("sharedHint")}</p>
        <ExpensesField
          title={r("sharedExpenses")}
          types={RUN_SHARED_EXPENSES}
          expenses={draft.sharedExpenses}
          onChange={(sharedExpenses) => set("sharedExpenses", sharedExpenses)}
          message={message}
          path="sharedExpenses"
        />
      </Group>

      <Group title={t("vehicleBack")}>
        <WhenField
          label={t("endedAt")}
          value={draft.endedAt}
          onChange={(value) => set("endedAt", value)}
          error={message("endedAt")}
          min={lastDropoff.date}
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
    </ReportFrame>
  );
}

// The driver's report for their run, from the link.
export function RunReportForm({
  run,
  token,
}: {
  run: NonNullable<DriverTrip["run"]>;
  token: string;
}) {
  const t = useTranslations("report.form");
  const client = useQueryClient();
  return (
    <RunReportEditor
      surface={{ kind: "driver", storage: runStorageKey(token) }}
      trips={run.trips}
      initial={() => freshRunDraft(run.trips)}
      send={async (report) => {
        const sent = await call(
          siteApi.driver.report.run.$put({ header: { "report-token": token }, json: report }),
        );
        client.setQueryData(reportKey(token), sent);
        toast.success(t("submit"));
      }}
    />
  );
}
