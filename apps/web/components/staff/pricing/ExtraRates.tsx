"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { IconClockHour4, IconMapPinPlus } from "@tabler/icons-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Dialog, DialogClose, DialogContent, DialogFooter } from "@/components/ui/Dialog";
import { Field } from "@/components/ui/Field";
import { MoneyInput } from "@/components/ui/MoneyInput";
import { Skeleton } from "@/components/ui/Skeleton";
import { toast } from "@/components/ui/Toast";
import { call, staffApi, useErrorMessage } from "@/lib/api";
import { extraRatesQuery } from "../queries";
import { useTripDates } from "../trips/format";

const RATE = /^\d{1,7}(\.\d{1,2})?$/;

// The extras' rates on the Prices page (docs/decisions.md, Extras): one line each, and a dialog to change them.
export function ExtraRates() {
  const t = useTranslations("staff.pricing.extras");
  const { price } = useTripDates();
  const rates = useQuery(extraRatesQuery).data;
  const [open, setOpen] = useState(false);
  const hours = (rates?.includedWaitingMinutes ?? 180) / 60;

  return (
    <Card className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:gap-6">
      <div className="flex min-w-0 flex-col gap-0.5">
        <h2 className="text-sm font-semibold text-foreground">{t("title")}</h2>
        <p className="text-xs text-muted">{t("description")}</p>
      </div>
      <dl className="flex flex-1 flex-wrap gap-x-6 gap-y-2 text-sm sm:justify-end">
        <Rate icon={IconMapPinPlus} label={t("extraStop")}>
          {rates ? t("perStop", { price: price(rates.extraStop) }) : null}
        </Rate>
        <Rate icon={IconClockHour4} label={t("waiting", { hours })}>
          {rates ? t("perHour", { price: price(rates.waitingHour) }) : null}
        </Rate>
      </dl>
      <Button variant="secondary" size="sm" onClick={() => setOpen(true)} disabled={!rates}>
        {t("change")}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent title={t("dialogTitle")} description={t("dialogDescription")}>
          {open && rates && (
            <RatesForm
              extraStop={rates.extraStop}
              waitingHour={rates.waitingHour}
              hours={hours}
              onDone={() => setOpen(false)}
            />
          )}
        </DialogContent>
      </Dialog>
    </Card>
  );
}

function Rate({
  icon: Icon,
  label,
  children,
}: {
  icon: typeof IconMapPinPlus;
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-center gap-2">
      <Icon aria-hidden className="size-4 text-muted" stroke={1.75} />
      <dt className="text-muted">{label}</dt>
      <dd className="font-medium text-foreground tabular-nums">
        {children ?? <Skeleton className="h-3.5 w-16" />}
      </dd>
    </div>
  );
}

function RatesForm({
  extraStop: initialStop,
  waitingHour: initialHour,
  hours,
  onDone,
}: {
  extraStop: string;
  waitingHour: string;
  hours: number;
  onDone: () => void;
}) {
  const t = useTranslations("staff.pricing.extras");
  const errorMessage = useErrorMessage();
  const client = useQueryClient();
  const [extraStop, setExtraStop] = useState(initialStop);
  const [waitingHour, setWaitingHour] = useState(initialHour);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const valid = RATE.test(extraStop) && RATE.test(waitingHour);

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const saved = await call(staffApi.pricing.extras.$put({ json: { extraStop, waitingHour } }));
      client.setQueryData(extraRatesQuery.queryKey, saved);
      toast.success(t("saved"));
      onDone();
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  };

  const clean = (value: string) => value.replace(/,/g, "");
  return (
    <div className="flex flex-col gap-5">
      {error && <Alert tone="danger" title={error} />}
      <Field label={t("extraStopLabel")} hint={t("extraStopHint")}>
        <MoneyInput
          autoFocus
          value={extraStop}
          onChange={(event) => setExtraStop(clean(event.target.value))}
        />
      </Field>
      <Field label={t("waitingLabel")} hint={t("waitingHint", { hours })}>
        <MoneyInput
          value={waitingHour}
          onChange={(event) => setWaitingHour(clean(event.target.value))}
        />
      </Field>
      <p className="text-xs text-muted">{t("booked")}</p>
      <DialogFooter>
        <DialogClose asChild>
          <Button variant="secondary">{t("cancel")}</Button>
        </DialogClose>
        <Button onClick={save} loading={busy} disabled={!valid}>
          {t("save")}
        </Button>
      </DialogFooter>
    </div>
  );
}
