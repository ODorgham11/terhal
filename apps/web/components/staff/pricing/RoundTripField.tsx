"use client";

import { useTranslations } from "next-intl";
import { roundTripProblem } from "@terhal/contracts";
import { Field } from "@/components/ui/Field";
import { MoneyInput } from "@/components/ui/MoneyInput";
import { toLatinDigits } from "@/lib/digits";
import { useTripDates } from "../trips/format";
import { PRICE } from "./PriceDrawer";

// Whether the round trip can be sent with this price: empty (none), or a price above it and at most twice it.
export const roundTripValid = (price: string, roundTrip: string) =>
  roundTrip === "" ||
  (PRICE.test(roundTrip) && PRICE.test(price) && !roundTripProblem(price, roundTrip));

type Props = { price: string; value: string; onChange: (value: string) => void };

// The optional price there and back in one booking (docs/decisions.md, Round-trip prices). Under it, what the return
// then costs, or why it can't be saved.
export function RoundTripField({ price, value, onChange }: Props) {
  const t = useTranslations("staff.pricing.roundTrip");
  const { price: money } = useTripDates();
  const priced = PRICE.test(price) && Number(price) > 0;
  const typed = value !== "" && PRICE.test(value);
  const tooLow = priced && typed && Number(value) <= Number(price);
  const tooHigh = priced && typed && Number(value) > 2 * Number(price);
  const returnCosts =
    priced && typed && !tooLow && !tooHigh
      ? ((Math.round(Number(value) * 100) - Math.round(Number(price) * 100)) / 100).toFixed(2)
      : null;

  return (
    <Field
      label={t("label")}
      optional
      error={
        value !== "" && !PRICE.test(value)
          ? t("invalid")
          : tooLow
            ? t("tooLow", { price: money(price) })
            : tooHigh
              ? t("tooHigh", { max: money((2 * Number(price)).toFixed(2)) })
              : undefined
      }
      hint={returnCosts ? t("returnCosts", { price: money(returnCosts) }) : t("hint")}
    >
      <MoneyInput
        value={value}
        onChange={(event) => onChange(toLatinDigits(event.target.value).replace(/,/g, ""))}
      />
    </Field>
  );
}
