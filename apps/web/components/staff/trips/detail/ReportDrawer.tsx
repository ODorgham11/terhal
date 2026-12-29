"use client";

import { useId, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { useQuery } from "@tanstack/react-query";
import { expenseTypes, type TripDetail } from "@terhal/contracts";
import { ReportEditor, draftFromReport, freshDraft } from "@/components/report/ReportForm";
import {
  RunReportEditor,
  freshRunDraft,
  runDraftFromReport,
} from "@/components/report/RunReportForm";
import { Button } from "@/components/ui/Button";
import { Drawer, DrawerClose, DrawerContent } from "@/components/ui/Drawer";
import { Skeleton } from "@/components/ui/Skeleton";
import { toast } from "@/components/ui/Toast";
import { call, staffApi } from "@/lib/api";
import { useTripChanged } from "./cache";

// Staff fill in a driver's report, or correct it, while the trip awaits it (also after reopening): the same form the
// driver has, with office fees too. A trip in a run has the run's report instead, for all its trips at once.

type Props = { trip: TripDetail; open: boolean; onOpenChange: (open: boolean) => void };

function ReportDrawerFrame({
  title,
  description,
  formId,
  open,
  onOpenChange,
  children,
}: {
  title: string;
  description: string;
  formId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
}) {
  const t = useTranslations("staff.trips.detail.reportEdit");
  return (
    <Drawer open={open} onOpenChange={onOpenChange}>
      <DrawerContent
        title={title}
        description={description}
        className="max-w-2xl"
        footer={
          <>
            <DrawerClose asChild>
              <Button variant="secondary">{t("cancel")}</Button>
            </DrawerClose>
            <Button type="submit" form={formId}>
              {t("save")}
            </Button>
          </>
        }
      >
        {open && children}
      </DrawerContent>
    </Drawer>
  );
}

function Loading() {
  return (
    <div className="flex flex-col gap-4">
      {[0, 1, 2, 3].map((row) => (
        <Skeleton key={row} className="h-16 w-full rounded-lg" />
      ))}
    </div>
  );
}

export function TripReportDrawer({ trip, open, onOpenChange }: Props) {
  const t = useTranslations("staff.trips.detail.reportEdit");
  const formId = useId();
  const changed = useTripChanged();
  const hasReport = trip.report !== null;
  const report = useQuery({
    queryKey: ["staff", "trip", trip.id, "report"],
    queryFn: () => call(staffApi.trips[":id"].report.$get({ param: { id: trip.id } })),
    enabled: open && hasReport,
  });

  return (
    <ReportDrawerFrame
      title={t(hasReport ? "editTitle" : "fillTitle", { code: trip.code })}
      description={t("description")}
      formId={formId}
      open={open}
      onOpenChange={onOpenChange}
    >
      {hasReport && !report.data ? (
        <Loading />
      ) : (
        <ReportEditor
          surface={{ kind: "staff", formId }}
          types={expenseTypes}
          feeHint={trip.office === null}
          initial={() =>
            report.data ? draftFromReport(report.data, trip.extraStops) : freshDraft(trip)
          }
          send={async (json) => {
            await call(staffApi.trips[":id"].report.$put({ param: { id: trip.id }, json }));
            await changed(trip.id);
            toast.success(t("saved"));
            onOpenChange(false);
          }}
        />
      )}
    </ReportDrawerFrame>
  );
}

export function RunReportDrawer({ trip, open, onOpenChange }: Props) {
  const t = useTranslations("staff.trips.detail.reportEdit");
  const formId = useId();
  const changed = useTripChanged();
  const run = trip.run;
  const submitted = run?.submitted ?? false;
  const report = useQuery({
    queryKey: ["staff", "trip", trip.id, "run-report"],
    queryFn: () => call(staffApi.trips[":id"]["run-report"].$get({ param: { id: trip.id } })),
    enabled: open && submitted,
  });
  if (!run) return null;

  return (
    <ReportDrawerFrame
      title={t(submitted ? "runEditTitle" : "runFillTitle")}
      description={t("runDescription")}
      formId={formId}
      open={open}
      onOpenChange={onOpenChange}
    >
      {submitted && !report.data ? (
        <Loading />
      ) : (
        <RunReportEditor
          surface={{ kind: "staff", formId }}
          trips={run.trips}
          types={expenseTypes}
          feeHint
          initial={() => (report.data ? runDraftFromReport(report.data) : freshRunDraft(run.trips))}
          send={async (json) => {
            await call(staffApi.trips[":id"]["run-report"].$put({ param: { id: trip.id }, json }));
            await Promise.all(run.trips.map((item) => changed(item.id)));
            toast.success(t("saved"));
            onOpenChange(false);
          }}
        />
      )}
    </ReportDrawerFrame>
  );
}
