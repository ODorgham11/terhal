"use client";

import { useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useQuery } from "@tanstack/react-query";
import { IconFileText, IconPlus } from "@tabler/icons-react";
import { RUN_MAX_TRIPS, type TripDetail } from "@terhal/contracts";
import { ConfirmDialog } from "@/components/staff/ConfirmDialog";
import { SectionCard } from "@/components/staff/SectionCard";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Select } from "@/components/ui/Select";
import { toast } from "@/components/ui/Toast";
import { call, staffApi, useErrorMessage } from "@/lib/api";
import { useRoute, useTripDates } from "../format";
import { TripStatusBadge } from "../TripStatusBadge";
import { useTripChanged } from "./cache";

// The run a trip is in (docs/decisions.md, Runs): the trips its driver does in one outing with the same car, reported
// together. Staff add the driver's other trips to it (also once it's under way) and take trips out, until the run's
// report is sent.

const JOINABLE = new Set(["CONFIRMED", "IN_PROGRESS", "AWAITING_REPORT"]);

// Shown for a trip that's in a run, or that could start one: a driver, no office, not reported yet.
export const showsRun = (trip: TripDetail) =>
  trip.run !== null ||
  (trip.driver !== null && trip.office === null && JOINABLE.has(trip.status) && !trip.report);

// `onReport` opens the run's report, once every trip in it awaits the report.
export function RunCard({ trip, onReport }: { trip: TripDetail; onReport?: () => void }) {
  const t = useTranslations("staff.trips.detail.run");
  const actions = useTranslations("staff.trips.detail.actions");
  const route = useRoute();
  const { dateTime } = useTripDates();
  const changed = useTripChanged();
  const errorMessage = useErrorMessage();
  const [picked, setPicked] = useState("");
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<{ id: string; code: string } | null>(null);

  const run = trip.run;
  const open = !run?.submitted;
  const room = (run?.trips.length ?? 1) < RUN_MAX_TRIPS;
  const candidates = useQuery({
    queryKey: ["staff", "trip", trip.id, "run-candidates", run?.trips.length ?? 0],
    queryFn: () => call(staffApi.trips[":id"]["run-candidates"].$get({ param: { id: trip.id } })),
    enabled: open && room,
  });
  const options = candidates.data?.data ?? [];

  // Every trip of the run shows it, so each one's page is reloaded.
  const reload = (ids: string[]) => Promise.all(ids.map((id) => changed(id)));
  const members = run?.trips.map((item) => item.id) ?? [trip.id];

  const add = async () => {
    if (!picked) return;
    setAdding(true);
    try {
      await call(
        staffApi.trips[":id"].run.$post({ param: { id: trip.id }, json: { tripId: picked } }),
      );
      await reload([...members, picked]);
      setPicked("");
      toast.success(t("added"));
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setAdding(false);
    }
  };

  const remove = async () => {
    if (!removing) return;
    await call(staffApi.trips[":id"].run.$delete({ param: { id: removing.id } }));
    await reload(members);
    toast.success(t("removed"));
  };

  return (
    <SectionCard
      title={t("title")}
      aside={run?.submitted ? <Badge tone="success">{t("submitted")}</Badge> : undefined}
    >
      <p className="text-sm text-muted">{run ? t("reportNote") : t("description")}</p>
      {run ? (
        <ol className="flex flex-col gap-2">
          {run.trips.map((item) => (
            <li key={item.id} className="flex items-stretch gap-2">
              <Link
                href={`/trips/${item.id}`}
                aria-current={item.id === trip.id ? "page" : undefined}
                className="flex min-w-0 flex-1 items-center justify-between gap-3 rounded-lg border border-border p-3 transition-colors duration-200 hover:bg-hover aria-[current=page]:bg-surface-muted"
              >
                <span className="flex min-w-0 flex-col">
                  <span className="text-sm font-medium text-primary" dir="ltr">
                    {item.code}
                  </span>
                  <span className="truncate text-xs text-foreground">{route(item)}</span>
                  <span className="text-xs text-muted">{dateTime(item.pickupDate)}</span>
                </span>
                <TripStatusBadge status={item.status} />
              </Link>
              {open && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setRemoving({ id: item.id, code: item.code })}
                  className="self-center text-muted hover:text-danger"
                >
                  {t("remove")}
                </Button>
              )}
            </li>
          ))}
        </ol>
      ) : (
        <p className="text-sm text-muted">{t("none")}</p>
      )}

      {open && room && (
        <div className="flex flex-col gap-2">
          {options.length === 0 ? (
            candidates.isSuccess && <p className="text-xs text-muted">{t("noCandidates")}</p>
          ) : (
            <div className="flex gap-2">
              <Select
                aria-label={t("pick")}
                placeholder={t("pick")}
                value={picked}
                onChange={(event) => setPicked(event.target.value)}
                className="min-w-0 flex-1"
              >
                {options.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.code} · {dateTime(option.pickupDate)} · {route(option)}
                  </option>
                ))}
              </Select>
              <Button
                variant="secondary"
                onClick={() => void add()}
                disabled={!picked}
                loading={adding}
              >
                <IconPlus aria-hidden className="size-4.5" stroke={1.75} />
                {t("add")}
              </Button>
            </div>
          )}
        </div>
      )}

      {onReport && run && (
        <Button variant="secondary" onClick={onReport}>
          <IconFileText aria-hidden className="size-5" stroke={1.75} />
          {actions(run.submitted ? "editRunReport" : "fillRunReport")}
        </Button>
      )}

      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(next) => !next && setRemoving(null)}
        title={t("removeTitle", { code: removing?.code ?? "" })}
        description={t("removeBody")}
        confirmLabel={t("remove")}
        tone="danger"
        onConfirm={remove}
      />
    </SectionCard>
  );
}
