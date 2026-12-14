"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { useQueryClient } from "@tanstack/react-query";
import type { PricingRow } from "@terhal/contracts";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Dialog, DialogClose, DialogContent, DialogFooter } from "@/components/ui/Dialog";
import { Field } from "@/components/ui/Field";
import { MoneyInput } from "@/components/ui/MoneyInput";
import { toast } from "@/components/ui/Toast";
import { call, staffApi, useErrorMessage } from "@/lib/api";
import { toLatinDigits } from "@/lib/digits";
import { useLocalName } from "../trips/format";
import { PRICE } from "./PriceDrawer";
import { ReturnLink, multiplierValid, otherPrice, otherPriceInRange } from "./ReturnLink";
import { RoundTripField, roundTripValid } from "./RoundTripField";

type Props = {
  rows: PricingRow[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDone?: () => void;
};

// One new price for one row or several selected ones. A single row's link with the same route the other way can be
// turned on or off here, with its multiplier; a linked row's other direction follows its new price.
export function ChangePriceDialog({ rows, open, onOpenChange, onDone }: Props) {
  const t = useTranslations("staff.pricing.change");
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={t("title", { count: rows.length })} description={t("description")}>
        {open && (
          <ChangeForm
            rows={rows}
            onDone={() => {
              onOpenChange(false);
              onDone?.();
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function ChangeForm({ rows, onDone }: { rows: PricingRow[]; onDone: () => void }) {
  const t = useTranslations("staff.pricing.change");
  const link = useTranslations("staff.pricing.link");
  const name = useLocalName();
  const errorMessage = useErrorMessage();
  const client = useQueryClient();
  const first = rows[0];
  const single = rows.length === 1 ? first : undefined;
  const [price, setPrice] = useState(
    rows.every((row) => row.price === first?.price) ? (first?.price ?? "") : "",
  );
  // One row's round trip can change here; several keep theirs (dropped if the new price leaves it out of range).
  const [roundTrip, setRoundTrip] = useState(single?.roundTripPrice ?? "");
  const [linked, setLinked] = useState(single?.link != null);
  const [multiplier, setMultiplier] = useState(
    single?.link && single.link.multiplier !== "1.00" ? single.link.multiplier : "",
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A route from a place to itself has no other direction to link.
  const linkable = single !== undefined && single.from.id !== single.to.id;
  const direction = single?.link?.direction ?? "there";
  const linkValid =
    !linkable ||
    !linked ||
    (multiplierValid(multiplier) && otherPriceInRange(otherPrice(price, multiplier, direction)));
  const valid =
    PRICE.test(price) &&
    Number(price) > 0 &&
    (!single || roundTripValid(price, roundTrip)) &&
    linkValid;

  // When both directions of a linked pair are selected, only the way there is sent: the way back follows it.
  const selectedIds = new Set(rows.map((row) => row.id));
  const toSend = rows.filter(
    (row) => !(row.link?.direction === "back" && selectedIds.has(row.link.partnerId)),
  );

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      if (single) {
        await call(
          staffApi.pricing[":id"].$patch({
            param: { id: single.id },
            json: {
              price,
              roundTripPrice: roundTrip || null,
              ...(linkable && {
                bothWays: linked,
                ...(linked && { multiplier: multiplier || null }),
              }),
            },
          }),
        );
      } else {
        for (const row of toSend) {
          await call(staffApi.pricing[":id"].$patch({ param: { id: row.id }, json: { price } }));
        }
      }
      await client.invalidateQueries({ queryKey: ["staff", "pricing"] });
      toast.success(t("saved", { count: rows.length }));
      onDone();
    } catch (failure) {
      setError(errorMessage(failure));
      await client.invalidateQueries({ queryKey: ["staff", "pricing"] });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      {error && <Alert tone="danger" title={error} />}
      <Field label={t("price")}>
        <MoneyInput
          autoFocus
          value={price}
          onChange={(event) => setPrice(toLatinDigits(event.target.value).replace(/,/g, ""))}
        />
      </Field>
      {single && <RoundTripField price={price} value={roundTrip} onChange={setRoundTrip} />}
      {single && linkable && (
        <ReturnLink
          checked={linked}
          onCheckedChange={setLinked}
          multiplier={multiplier}
          onMultiplierChange={setMultiplier}
          price={price}
          direction={direction}
          otherRoute={{ from: name(single.to), to: name(single.from) }}
        />
      )}
      {!single && rows.some((row) => row.link) && (
        <p className="text-xs text-muted">{link("selectionNote")}</p>
      )}
      <DialogFooter>
        <DialogClose asChild>
          <Button variant="secondary">{t("cancel")}</Button>
        </DialogClose>
        <Button onClick={save} loading={busy} disabled={!valid}>
          {t("submit")}
        </Button>
      </DialogFooter>
    </div>
  );
}
