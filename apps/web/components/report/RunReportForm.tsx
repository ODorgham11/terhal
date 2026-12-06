"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "motion/react";
import {
  RUN_SHARED_EXPENSES,
  SubmitRunReport,
  type DriverRunTrip,
  type DriverTrip,
} from "@terhal/contracts";
import { ConfirmDialog } from "@/components/staff/ConfirmDialog";
import { cairoParts } from "@/components/staff/booking/cairo";
import { useRoute } from "@/components/staff/trips/format";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Field } from "@/components/ui/Field";
import { Input } from "@/components/ui/Input";
import { MoneyInput } from "@/components/ui/MoneyInput";
import { fade } from "@/components/ui/Motion";
import { WholeNumberInput } from "@/components/ui/WholeNumberInput";
import { toast } from "@/components/ui/Toast";
import { call, isApiError, siteApi } from "@/lib/api";
import { reportKey } from "./keys";
import {
  ExpensesField,
  Group,
  StopsField,
  WhenField,
  errorsFrom,
  expensesPayload,
  instant,
  stopsPayload,
  storageKey,
  whenOf,
  type Errors,
  type Expense,
  type Stop,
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
  stops: Stop[];
  expenses: Expense[];
};
type Draft = {
  startedAt: When;
  vehiclePickup: string;
  startMileage: string;
  trips: TripDraft[];
  sharedExpenses: Expense[];
  vehicleDropoff: string;
  endedAt: When;
  endMileage: string;
};

const dayOf = (trip: DriverRunTrip) => cairoParts(new Date(trip.pickupDate)).date;

const freshTrip = (trip: DriverRunTrip): TripDraft => ({
  code: trip.code,
  pickupAt: { date: dayOf(trip), time: "" },
  dropoffAt: { date: dayOf(trip), time: "" },
  dropoffMileage: "",
  cashCollected: "",
  stops: [],
  expenses: [],
});

const freshDraft = (trips: DriverRunTrip[]): Draft => {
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

const runStorageKey = (token: string) => `${storageKey(token)}.run`;

const loadDraft = (token: string): Draft | null => {
  try {
    const saved = window.localStorage.getItem(runStorageKey(token));
    return saved ? (JSON.parse(saved) as Draft) : null;
  } catch {
    return null;
  }
};

const whole = (value: string) => (value === "" ? Number.NaN : Number(value));

const payloadOf = (draft: Draft) => ({
  startedAt: instant(draft.startedAt),
  vehiclePickup: draft.vehiclePickup,
  startMileage: whole(draft.startMileage),
  trips: draft.trips.map((trip) => ({
    code: trip.code,
    pickupAt: instant(trip.pickupAt),
    dropoffAt: instant(trip.dropoffAt),
    dropoffMileage: whole(trip.dropoffMileage),
    cashCollected: trip.cashCollected.trim() || "0",
    stops: stopsPayload(trip.stops),
    expenses: expensesPayload(trip.expenses),
  })),
  sharedExpenses: expensesPayload(draft.sharedExpenses),
  vehicleDropoff: draft.vehicleDropoff,
  endedAt: instant(draft.endedAt),
  endMileage: whole(draft.endMileage),
});

const errorsOf = (draft: Draft): Errors => {
  const payload = payloadOf(draft);
  return errorsFrom(SubmitRunReport.safeParse(payload), payload, {
    order: { pickupAt: "afterCarTaken", dropoffAt: "afterPickup", endedAt: "afterLastDropoff" },
    mileage: "mileageBefore",
  });
};

export function RunReportForm({
  run,
  token,
}: {
  run: NonNullable<DriverTrip["run"]>;
  token: string;
}) {
  const t = useTranslations("report.form");
  const r = useTranslations("report.runForm");
  const route = useRoute();
  const client = useQueryClient();
  const [saved, setSaved] = useState<Draft>(() => loadDraft(token) ?? freshDraft(run.trips));
  const [tried, setTried] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [serverErrors, setServerErrors] = useState<Errors>({});

  // The run's trips as they are now, in pickup order: a trip added or taken out since the draft was started gets its
  // part added or dropped, and what was typed for the others stays.
  const draft: Draft = {
    ...saved,
    trips: run.trips.map(
      (trip) => saved.trips.find((part) => part.code === trip.code) ?? freshTrip(trip),
    ),
  };
  const errors = tried ? { ...errorsOf(draft), ...serverErrors } : {};
  const message = (path: string) => (errors[path] ? t(`errors.${errors[path]}`) : undefined);

  useEffect(() => {
    try {
      window.localStorage.setItem(runStorageKey(token), JSON.stringify(saved));
    } catch {
      // Private browsing: the draft just isn't kept.
    }
  }, [saved, token]);

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => {
    setSaved({ ...draft, [key]: value });
    setServerErrors({});
  };
  const setTrip = (code: string, change: Partial<TripDraft>) =>
    set(
      "trips",
      draft.trips.map((trip) => (trip.code === code ? { ...trip, ...change } : trip)),
    );

  const review = () => {
    setTried(true);
    if (Object.keys(errorsOf(draft)).length > 0) {
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }
    setConfirming(true);
  };

  const submit = async () => {
    try {
      const parsed = SubmitRunReport.parse(payloadOf(draft));
      const sent = await call(
        siteApi.driver.report.run.$put({ header: { "report-token": token }, json: parsed }),
      );
      window.localStorage.removeItem(runStorageKey(token));
      client.setQueryData(reportKey(token), sent);
      toast.success(t("submit"));
    } catch (error) {
      if (isApiError(error) && error.code === "VALIDATION_FAILED") {
        setServerErrors(Object.fromEntries(error.errors.map((issue) => [issue.path, "invalid"])));
        setConfirming(false);
        return;
      }
      throw error;
    }
  };

  const hasErrors = Object.keys(errors).length > 0;
  const lastDropoff = draft.trips.at(-1)?.dropoffAt ?? draft.startedAt;

  return (
    <section className="flex flex-col gap-5 rounded-2xl border border-border bg-white p-5 shadow-xs">
      <div className="flex flex-col gap-0.5">
        <h2 className="text-lg leading-6 font-semibold text-foreground">{r("title")}</h2>
        <p className="text-sm text-muted">{t("description")}</p>
      </div>
      <AnimatePresence initial={false}>
        {hasErrors && (
          <motion.div key="fix" {...fade}>
            <Alert tone="danger" title={t("fix")} />
          </motion.div>
        )}
      </AnimatePresence>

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
        const trip = run.trips[index];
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
            <Field label={t("cashCollected")} optional error={message(`${at}.cashCollected`)}>
              <MoneyInput
                placeholder="0"
                value={part.cashCollected}
                onChange={(event) => setTrip(part.code, { cashCollected: event.target.value })}
              />
            </Field>
            <ExpensesField
              title={r("tripExpenses")}
              expenses={part.expenses}
              onChange={(expenses) => setTrip(part.code, { expenses })}
              message={message}
              path={`${at}.expenses`}
            />
          </Group>
        );
      })}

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

      <Button size="lg" onClick={review}>
        {t("submit")}
      </Button>

      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={t("confirmTitle")}
        description={r("confirmBody", { count: draft.trips.length })}
        confirmLabel={t("submit")}
        onConfirm={submit}
      />
    </section>
  );
}
