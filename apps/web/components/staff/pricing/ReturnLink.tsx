"use client";

import { useTranslations } from "next-intl";
import { AnimatePresence, motion } from "motion/react";
import { MAX_PRICE, MAX_RETURN_MULTIPLIER } from "@terhal/contracts";
import { Checkbox } from "@/components/ui/Checkbox";
import { Field } from "@/components/ui/Field";
import { Input } from "@/components/ui/Input";
import { fade } from "@/components/ui/Motion";
import { toLatinDigits } from "@/lib/digits";
import { useTripDates } from "../trips/format";
import { PRICE } from "./PriceDrawer";

const MULTIPLIER = /^\d{1,2}(\.\d{1,2})?$/;

// Blank means ×1.
export const multiplierValid = (value: string) =>
  value === "" ||
  (MULTIPLIER.test(value) && Number(value) > 0 && Number(value) <= MAX_RETURN_MULTIPLIER);

// What the other direction will cost, as the server works it out: the way back is the way there times the multiplier,
// the way there the way back divided by it, rounded to the piastre. Null while either number isn't valid yet.
export const otherPrice = (price: string, multiplier: string, direction: "there" | "back") => {
  if (!PRICE.test(price) || !multiplierValid(multiplier)) return null;
  const factor = multiplier === "" ? 1 : Number(multiplier);
  const value = direction === "there" ? Number(price) * factor : Number(price) / factor;
  return Math.round(value * 100) / 100;
};

// The other direction would cost less than a piastre or more than the cap.
export const otherPriceInRange = (value: number | null) =>
  value === null || (value > 0 && value <= MAX_PRICE);

type Props = {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  multiplier: string;
  onMultiplierChange: (value: string) => void;
  // The edited price, and whether its row is the way there (the multiplier gives the way back) or the way back.
  price: string;
  direction: "there" | "back";
  // The route the other way, once both ends are known.
  otherRoute?: { from: string; to: string };
  // Said under the box while adding: the other direction is added too.
  adds?: string;
};

// "Same price the other way": links a route's two directions, so changing either price changes the other, with an
// optional multiplier (way back = way there × it). The multiplier opens under the box while it's ticked.
export function ReturnLink({
  checked,
  onCheckedChange,
  multiplier,
  onMultiplierChange,
  price,
  direction,
  otherRoute,
  adds,
}: Props) {
  const t = useTranslations("staff.pricing.link");
  const { price: money } = useTripDates();
  const other = otherPrice(price, multiplier, direction);
  const inRange = otherPriceInRange(other);
  const invalid = !multiplierValid(multiplier);

  return (
    <div className="flex flex-col">
      <Checkbox
        label={t("label")}
        description={
          <>
            {adds && <span className="block">{adds}</span>}
            <span className="block">{t("note")}</span>
          </>
        }
        checked={checked}
        onChange={(event) => onCheckedChange(event.target.checked)}
      />
      <AnimatePresence initial={false}>
        {checked && (
          <motion.div
            key="multiplier"
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            transition={fade.transition}
            className="overflow-hidden"
          >
            <div className="ps-7.5 pt-4">
              <Field
                label={t(direction === "there" ? "multiplier" : "multiplierBack")}
                optional
                error={
                  invalid
                    ? t("invalid", { max: MAX_RETURN_MULTIPLIER })
                    : !inRange && other !== null
                      ? t("outOfRange", { price: money(other.toFixed(2)) })
                      : undefined
                }
                hint={
                  other !== null && otherRoute
                    ? t("preview", { ...otherRoute, price: money(other.toFixed(2)) })
                    : t("hint", { there: money("10000.00"), back: money("7000.00") })
                }
              >
                <Input
                  inputMode="decimal"
                  autoComplete="off"
                  dir="ltr"
                  placeholder="1"
                  value={multiplier}
                  onChange={(event) =>
                    onMultiplierChange(toLatinDigits(event.target.value).replace(/[^\d.]/g, ""))
                  }
                  startAdornment={<span className="text-sm font-medium">×</span>}
                  inputClassName="ps-8 tabular-nums"
                  className="sm:max-w-40"
                />
              </Field>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
