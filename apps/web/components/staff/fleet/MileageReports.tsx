"use client";

import { useState } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { useQuery } from "@tanstack/react-query";
import { AnimatePresence, motion } from "motion/react";
import { IconDownload, IconFileSpreadsheet, IconGauge } from "@tabler/icons-react";
import { MILEAGE_STEP, type MileageReport } from "@terhal/contracts";
import { SectionCard } from "@/components/staff/SectionCard";
import { useTripDates } from "@/components/staff/trips/format";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { fade } from "@/components/ui/Motion";
import { Skeleton } from "@/components/ui/Skeleton";
import { toast } from "@/components/ui/Toast";
import { call, staffApi, useErrorMessage } from "@/lib/api";

// A company car's report for each 10,000 km it drives (docs/decisions.md, Mileage reports): written on its own once a
// driver's report shows the car past a mark, newest first, each with its stretch's figures and its workbook.
export function MileageReports({ vehicleId }: { vehicleId: string }) {
  const t = useTranslations("staff.fleet.vehicle.mileage");
  const format = useFormatter();
  const reports = useQuery({
    queryKey: ["staff", "vehicles", vehicleId, "mileage-reports"],
    queryFn: () =>
      call(staffApi.vehicles[":id"]["mileage-reports"].$get({ param: { id: vehicleId } })),
  });

  return (
    <SectionCard title={t("title")} contentClassName="gap-0">
      {reports.isPending ? (
        <div role="status" className="flex flex-col divide-y divide-border">
          {[0, 1].map((row) => (
            <div key={row} aria-hidden className="flex items-center gap-3 py-3">
              <Skeleton className="size-9 rounded-lg" />
              <div className="flex flex-1 flex-col gap-1.5">
                <Skeleton className="h-3.5 w-40" />
                <Skeleton className="h-3 w-64 max-w-full" />
              </div>
            </div>
          ))}
        </div>
      ) : reports.data?.data.length ? (
        <ul className="flex flex-col divide-y divide-border">
          <AnimatePresence initial={false}>
            {reports.data.data.map((report) => (
              <ReportRow key={report.milestone} vehicleId={vehicleId} report={report} />
            ))}
          </AnimatePresence>
        </ul>
      ) : (
        <EmptyState
          icon={IconGauge}
          className="py-8"
          title={t("emptyTitle")}
          description={t("emptyBody", { step: format.number(MILEAGE_STEP) })}
        />
      )}
    </SectionCard>
  );
}

function ReportRow({ vehicleId, report }: { vehicleId: string; report: MileageReport }) {
  const t = useTranslations("staff.fleet.vehicle.mileage");
  const format = useFormatter();
  const { price } = useTripDates();
  const errorMessage = useErrorMessage();
  const [busy, setBusy] = useState(false);

  // The link is signed and short-lived, so it's asked for at the moment of downloading.
  const download = async () => {
    setBusy(true);
    try {
      const link = await call(
        staffApi.vehicles[":id"]["mileage-reports"][":milestone"].$get({
          param: { id: vehicleId, milestone: String(report.milestone) },
        }),
      );
      window.location.assign(link.url);
    } catch (failure) {
      toast.error(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  };

  return (
    <motion.li {...fade} className="flex items-center gap-3 py-3 first:pt-1 last:pb-0">
      <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-success-soft text-success">
        <IconFileSpreadsheet aria-hidden className="size-5" stroke={1.75} />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-sm font-medium text-foreground tabular-nums">
          {t("stretch", {
            from: format.number(report.fromMileage),
            to: format.number(report.milestone),
          })}
        </span>
        <span className="text-xs text-muted tabular-nums">
          {t("figures", {
            trips: report.trips,
            distance: format.number(report.distance),
            revenue: price(report.revenue),
            costs: price(report.costs),
          })}
        </span>
      </span>
      <Button variant="secondary" size="sm" loading={busy} onClick={() => void download()}>
        <IconDownload aria-hidden className="size-4" stroke={1.75} />
        {t("download")}
      </Button>
    </motion.li>
  );
}
