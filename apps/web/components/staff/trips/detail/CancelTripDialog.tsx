"use client";

import { useTranslations } from "next-intl";
import { useQuery } from "@tanstack/react-query";
import type { UseFormRegisterReturn } from "react-hook-form";
import { CancelTrip, cancelReasons, type CancelPreview, type Trip } from "@terhal/contracts";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Checkbox } from "@/components/ui/Checkbox";
import { Dialog, DialogClose, DialogContent, DialogFooter } from "@/components/ui/Dialog";
import { Form, FormError, FormField } from "@/components/ui/Form";
import { Radio, RadioGroup } from "@/components/ui/Radio";
import { Skeleton } from "@/components/ui/Skeleton";
import { Textarea } from "@/components/ui/Textarea";
import { call, isApiError, staffApi } from "@/lib/api";
import { useZodForm } from "@/lib/forms/useZodForm";
import { useTripDates } from "../format";
import { useTripChanged } from "./cache";

type Props = { trip: Trip; open: boolean; onOpenChange: (open: boolean) => void };

export function CancelTripDialog({ trip, open, onOpenChange }: Props) {
  const t = useTranslations("staff.trips.detail.cancelTrip");
  const fields = useTranslations("common.fields");
  const changed = useTripChanged();
  const form = useZodForm(CancelTrip, {
    defaultValues: { reason: "CUSTOMER_REQUEST", note: undefined, repriceReturn: true },
  });
  const { returnTripId } = trip;
  // The return this leaves behind, if it costs more on its own. Asked for afresh each time the dialog opens: it's what
  // staff decide the price on.
  const preview = useQuery({
    queryKey: ["staff", "trip-cancel-preview", trip.id],
    queryFn: () => call(staffApi.trips[":id"]["cancel-preview"].$get({ param: { id: trip.id } })),
    enabled: open && returnTripId !== null,
    staleTime: 0,
    refetchOnWindowFocus: false,
  });
  const returnTrip = preview.isError ? null : (preview.data?.returnTrip ?? null);
  const other = form.watch("reason") === "OTHER";

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) form.reset();
        onOpenChange(next);
      }}
    >
      <DialogContent title={t("title", { code: trip.code })} description={t("description")}>
        <Form
          form={form}
          onSubmit={async (values) => {
            // Only what staff were shown and left ticked: a return that isn't there to reprice never is.
            const repriceReturn = values.repriceReturn && returnTrip?.status === "PENDING";
            try {
              await call(
                staffApi.trips[":id"].cancel.$post({
                  param: { id: trip.id },
                  json: { ...values, repriceReturn },
                }),
              );
            } catch (error) {
              if (isApiError(error) && error.code === "RETURN_NOT_REPRICEABLE") {
                await preview.refetch();
              }
              throw error;
            }
            await Promise.all([changed(trip.id), returnTripId && changed(returnTripId)]);
            onOpenChange(false);
          }}
        >
          <FormError />
          <RadioGroup legend={t("reason")} error={form.formState.errors.reason?.message}>
            {cancelReasons.map((reason) => (
              <Radio
                key={reason}
                value={reason}
                label={t(`reasons.${reason}`)}
                {...form.register("reason")}
              />
            ))}
          </RadioGroup>
          <FormField name="note" label={fields("note")} optional={!other}>
            <Textarea
              rows={3}
              {...form.register("note", {
                setValueAs: (value: string) => value.trim() || undefined,
              })}
            />
          </FormField>
          {preview.isLoading && (
            <div role="status">
              <span className="sr-only">{t("returnTrip.checking")}</span>
              <Skeleton className="h-16 w-full" />
            </div>
          )}
          {preview.isError && <Alert tone="warning" title={t("returnTrip.unknown")} />}
          {returnTrip && (
            <ReturnPrice
              returnTrip={returnTrip}
              // A staff member's own booking was agreed on the phone: nobody is asked.
              asksCustomer={trip.booker.type !== "STAFF"}
              checkbox={form.register("repriceReturn")}
            />
          )}
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="secondary">{t("keep")}</Button>
            </DialogClose>
            <Button
              type="submit"
              variant="danger"
              // Not before staff can see what happens to the return's price.
              disabled={preview.isFetching}
              loading={form.formState.isSubmitting}
            >
              {t("submit")}
            </Button>
          </DialogFooter>
        </Form>
      </DialogContent>
    </Dialog>
  );
}

// What cancelling only the outbound does to the return's price, and the choice staff have while it's pending.
function ReturnPrice({
  returnTrip,
  asksCustomer,
  checkbox,
}: {
  returnTrip: NonNullable<CancelPreview["returnTrip"]>;
  asksCustomer: boolean;
  checkbox: UseFormRegisterReturn;
}) {
  const t = useTranslations("staff.trips.detail.cancelTrip.returnTrip");
  const { price } = useTripDates();
  const oneWay = price(returnTrip.oneWayPrice);

  return (
    <div className="flex flex-col gap-3 rounded-lg border border-border bg-surface-muted p-3">
      <p className="text-sm text-foreground">
        {t("keeps", { code: returnTrip.code, current: price(returnTrip.currentPrice), oneWay })}
      </p>
      {returnTrip.status === "PENDING" ? (
        <Checkbox
          label={t("reprice", { oneWay })}
          description={asksCustomer && t("asksCustomer")}
          {...checkbox}
        />
      ) : (
        <p className="text-sm text-muted">{t("confirmed")}</p>
      )}
    </div>
  );
}
