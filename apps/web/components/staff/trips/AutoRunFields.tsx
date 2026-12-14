"use client";

import { useTranslations } from "next-intl";
import { AnimatePresence, motion } from "motion/react";
import { TRIP_DURATION_MAX_MINUTES } from "@terhal/contracts";
import { Field } from "@/components/ui/Field";
import { fade } from "@/components/ui/Motion";
import { Select } from "@/components/ui/Select";
import { Switch } from "@/components/ui/Switch";
import { WholeNumberInput } from "@/components/ui/WholeNumberInput";

// Automatic start and end (docs/decisions.md, Automatic trips): on, the trip starts at its pickup and ends after its
// duration, by a job. The duration is typed as hours and a quarter of an hour.
export interface AutoRun {
  on: boolean;
  hours: string;
  minutes: string;
}

const QUARTERS = ["0", "15", "30", "45"];

export const autoRunOf = (durationMinutes: number | null, on = true): AutoRun => ({
  on,
  hours: durationMinutes === null ? "" : String(Math.floor(durationMinutes / 60)),
  minutes: durationMinutes === null ? "0" : String(durationMinutes % 60),
});

// The duration in minutes, or null when none or out of range is given.
export const durationOf = ({ hours, minutes }: AutoRun) => {
  if (hours === "") return null;
  const total = Number(hours) * 60 + Number(minutes);
  return total > 0 && total <= TRIP_DURATION_MAX_MINUTES ? total : null;
};

// On, it needs a duration.
export const autoRunInvalid = (value: AutoRun) => value.on && durationOf(value) === null;

// What the API takes: the switch, and the duration when it's on.
export const autoRunInput = (value: AutoRun) =>
  value.on
    ? { autoRun: true, durationMinutes: durationOf(value) ?? undefined }
    : { autoRun: false };

// "2 h 30 min", "45 min", "3 h".
export const useDuration = () => {
  const t = useTranslations("staff.trips.autoRun");
  return (total: number) => {
    const hours = Math.floor(total / 60);
    const minutes = total % 60;
    if (hours === 0) return t("minutesShort", { count: minutes });
    if (minutes === 0) return t("hoursShort", { count: hours });
    return t("join", {
      hours: t("hoursShort", { count: hours }),
      minutes: t("minutesShort", { count: minutes }),
    });
  };
};

// The form's gap, so the duration opens and closes without a jump.
const offsets = {
  4: { outer: "-mt-4", inner: "pt-4" },
  5: { outer: "-mt-5", inner: "pt-5" },
} as const;

export function AutoRunFields({
  value,
  onChange,
  invalid = false,
  gap = 4,
}: {
  value: AutoRun;
  onChange: (value: AutoRun) => void;
  // Show the duration's error.
  invalid?: boolean;
  gap?: keyof typeof offsets;
}) {
  const t = useTranslations("staff.trips.autoRun");
  // The minutes may not be a quarter when the duration came from elsewhere: listed too, so the select shows it.
  const minutes = QUARTERS.includes(value.minutes) ? QUARTERS : [...QUARTERS, value.minutes];

  return (
    <>
      <Switch
        label={t("label")}
        description={t("description")}
        checked={value.on}
        onChange={(event) => onChange({ ...value, on: event.target.checked })}
      />
      <AnimatePresence initial={false}>
        {value.on && (
          <motion.div
            key="duration"
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            transition={fade.transition}
            className={`${offsets[gap].outer} overflow-hidden`}
          >
            <div className={`grid gap-4 sm:grid-cols-2 ${offsets[gap].inner}`}>
              <Field
                label={t("hours")}
                hint={invalid ? undefined : t("hint")}
                error={invalid ? t("error") : undefined}
              >
                <WholeNumberInput
                  maxLength={2}
                  placeholder="2"
                  value={value.hours}
                  onChange={(event) => onChange({ ...value, hours: event.target.value })}
                />
              </Field>
              <Field label={t("minutes")}>
                <Select
                  value={value.minutes}
                  onChange={(event) => onChange({ ...value, minutes: event.target.value })}
                >
                  {minutes.map((option) => (
                    <option key={option} value={option}>
                      {t("minuteOption", { minutes: Number(option) })}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
