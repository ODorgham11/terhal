"use client";

import { useState, type ReactNode } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "motion/react";
import { IconPlayerPlay, IconPlayerStop, IconPlus, IconRoute } from "@tabler/icons-react";
import { RUN_MAX_TRIPS, type DriverTrip } from "@terhal/contracts";
import { ConfirmDialog } from "@/components/staff/ConfirmDialog";
import { TripStatusBadge } from "@/components/staff/trips/TripStatusBadge";
import { useRoute, useTripDates } from "@/components/staff/trips/format";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { fade } from "@/components/ui/Motion";
import { toast } from "@/components/ui/Toast";
import { call, siteApi } from "@/lib/api";
import { useErrorMessage } from "@/lib/api/messages";
import { reportKey } from "./keys";
import { ReportSummary } from "./ReportSummary";

// Runs on the driver's page (docs/decisions.md, Runs): the trips the driver does in one outing with one car, each
// started and ended as they go, reported once at the end.

type Run = NonNullable<DriverTrip["run"]>;

const card = "flex flex-col gap-4 rounded-2xl border border-border bg-white p-5 shadow-xs";

// The driver's other trips that could be done in the same outing, each with a button to add it.
function NextTrips({ trip, token }: { trip: DriverTrip; token: string }) {
  const t = useTranslations("report.run");
  const route = useRoute();
  const { dateTime } = useTripDates();
  const client = useQueryClient();
  const errorMessage = useErrorMessage();
  const [adding, setAdding] = useState<string | null>(null);

  const add = async (code: string) => {
    setAdding(code);
    try {
      const next = await call(
        siteApi.driver.report.run.$post({ header: { "report-token": token }, json: { code } }),
      );
      client.setQueryData(reportKey(token), next);
      toast.success(t("added"));
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setAdding(null);
    }
  };

  return (
    <ul className="flex flex-col divide-y divide-border rounded-xl border border-border">
      {trip.nextTrips.map((next) => (
        <li key={next.code} className="flex items-center justify-between gap-3 p-3">
          <div className="flex min-w-0 flex-col">
            <span className="text-sm font-medium text-primary" dir="ltr">
              {next.code}
            </span>
            <span className="truncate text-[0.9375rem] font-medium text-foreground">
              {route(next)}
            </span>
            <span className="text-[0.8125rem] text-muted">{dateTime(next.pickupDate)}</span>
          </div>
          <Button
            variant="secondary"
            size="sm"
            loading={adding === next.code}
            disabled={adding !== null}
            onClick={() => void add(next.code)}
          >
            <IconPlus aria-hidden className="size-4" stroke={1.75} />
            {t("add")}
          </Button>
        </li>
      ))}
    </ul>
  );
}

// Offered on a trip that's on its own, while the driver could still add another to the same outing.
export function JoinCard({ trip, token }: { trip: DriverTrip; token: string }) {
  const t = useTranslations("report.run");
  return (
    <section className={card}>
      <div className="flex flex-col gap-0.5">
        <h2 className="text-base font-semibold text-foreground">{t("joinTitle")}</h2>
        <p className="text-sm text-muted">{t("joinBody")}</p>
      </div>
      <NextTrips trip={trip} token={token} />
    </section>
  );
}

type Pending = { step: "start" | "end" | "remove"; code: string } | null;

// The run's trips in pickup order, each with what the driver can do with it now.
export function RunCard({ trip, run, token }: { trip: DriverTrip; run: Run; token: string }) {
  const t = useTranslations("report.run");
  const states = useTranslations("report.states");
  const route = useRoute();
  const { dateTime } = useTripDates();
  const client = useQueryClient();
  const [pending, setPending] = useState<Pending>(null);
  const canAdd = run.open && trip.nextTrips.length > 0 && run.trips.length < RUN_MAX_TRIPS;

  const act = async ({ step, code }: NonNullable<Pending>) => {
    const header = { "report-token": token };
    const next =
      step === "remove"
        ? await call(siteApi.driver.report.run.leave.$post({ header, json: { code } }))
        : await call(siteApi.driver.report[step].$post({ header, query: { code } }));
    client.setQueryData(reportKey(token), next);
    toast.success(
      step === "remove"
        ? t("removed")
        : states(step === "start" ? "confirmed.done" : "inProgress.done"),
    );
  };

  return (
    <section className={card}>
      <div className="flex items-start gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary-soft text-primary">
          <IconRoute aria-hidden className="size-5" stroke={1.75} />
        </span>
        <div className="flex min-w-0 flex-col">
          <h1 className="text-lg leading-6 font-semibold text-foreground">{t("title")}</h1>
          <p className="text-sm text-muted">{run.open ? t("body") : t("sentBody")}</p>
        </div>
      </div>

      <ol className="flex flex-col divide-y divide-border rounded-xl border border-border">
        <AnimatePresence initial={false}>
          {run.trips.map((item) => (
            <motion.li key={item.code} {...fade} className="flex flex-col gap-3 p-3">
              <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 flex-col">
                  <span className="flex items-center gap-2">
                    <span className="text-sm font-medium text-primary" dir="ltr">
                      {item.code}
                    </span>
                    {item.code === trip.code && <Badge tone="neutral">{t("thisLink")}</Badge>}
                  </span>
                  <span className="text-[0.9375rem] font-medium text-foreground">
                    {route(item)}
                  </span>
                  <span className="text-[0.8125rem] text-muted">{dateTime(item.pickupDate)}</span>
                </div>
                <TripStatusBadge status={item.status} />
              </div>
              {run.open && (
                <div className="flex flex-wrap gap-2">
                  {item.status === "CONFIRMED" && (
                    <Button
                      size="sm"
                      onClick={() => setPending({ step: "start", code: item.code })}
                    >
                      <IconPlayerPlay aria-hidden className="size-4" stroke={1.75} />
                      {t("start")}
                    </Button>
                  )}
                  {item.status === "IN_PROGRESS" && (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => setPending({ step: "end", code: item.code })}
                    >
                      <IconPlayerStop aria-hidden className="size-4" stroke={1.75} />
                      {t("end")}
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="ghost"
                    className="text-muted hover:text-danger"
                    onClick={() => setPending({ step: "remove", code: item.code })}
                  >
                    {t("remove")}
                  </Button>
                </div>
              )}
            </motion.li>
          ))}
        </AnimatePresence>
      </ol>

      {canAdd && (
        <div className="flex flex-col gap-3">
          <span className="text-sm font-medium text-foreground">{t("addMore")}</span>
          <NextTrips trip={trip} token={token} />
        </div>
      )}

      <ConfirmDialog
        open={pending !== null}
        onOpenChange={(open) => !open && setPending(null)}
        title={
          pending
            ? t(
                pending.step === "remove"
                  ? "removeTitle"
                  : pending.step === "start"
                    ? "startTitle"
                    : "endTitle",
                { code: pending.code },
              )
            : ""
        }
        description={
          pending?.step === "remove"
            ? t("removeBody")
            : pending?.step === "start"
              ? states("confirmed.confirmBody")
              : states("inProgress.confirmBody")
        }
        confirmLabel={
          pending?.step === "remove" ? t("remove") : t(pending?.step === "end" ? "end" : "start")
        }
        onConfirm={() => (pending ? act(pending) : Promise.resolve())}
      />
    </section>
  );
}

// The run's report as sent: the outing (the car, the distance, the shared costs), then each trip's part.
export function RunSummary({ report }: { report: NonNullable<Run["report"]> }) {
  const t = useTranslations("report.summary");
  const r = useTranslations("report.runSummary");
  const types = useTranslations("staff.trips.detail.report.expenseTypes");
  const units = useTranslations("report.form");
  const format = useFormatter();
  const { dateTime, price } = useTripDates();

  return (
    <div className="flex flex-col gap-4">
      <section className={card}>
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="text-lg font-semibold text-foreground">{r("title")}</h2>
          <span className="text-xs text-muted">
            {t("sentAt", { date: dateTime(report.submittedAt) })}
          </span>
        </div>
        <dl className="flex flex-col gap-3 text-sm">
          <Row label={t("car")}>
            <span className="block">
              {t("out", { time: dateTime(report.startedAt), place: report.vehiclePickup })}
            </span>
            <span className="block">
              {t("back", { time: dateTime(report.endedAt), place: report.vehicleDropoff })}
            </span>
          </Row>
          <Row label={t("distance")}>
            {format.number(report.endMileage - report.startMileage)} {units("km")}
            <span className="block text-xs text-muted tabular-nums" dir="ltr">
              {format.number(report.startMileage)} → {format.number(report.endMileage)}
            </span>
          </Row>
          <Row label={r("shared")}>
            {report.sharedExpenses.length === 0
              ? t("noExpenses")
              : report.sharedExpenses.map((expense) => (
                  <span key={expense.id} className="block">
                    {types(expense.type)} · {price(expense.amount)}
                  </span>
                ))}
          </Row>
        </dl>
      </section>
      {report.trips.map((part) => (
        <ReportSummary key={part.code} report={part.report} title={part.code} />
      ))}
    </div>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 border-t border-border pt-3 first:border-0 first:pt-0">
      <dt className="shrink-0 text-muted">{label}</dt>
      <dd className="min-w-0 text-end text-foreground tabular-nums">{children}</dd>
    </div>
  );
}
