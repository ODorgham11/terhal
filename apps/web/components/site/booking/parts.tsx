"use client";

import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import { AnimatePresence, motion } from "motion/react";
import { IconArrowRight, IconMinus, IconPlus } from "@tabler/icons-react";
import { DirectionalIcon } from "@/components/DirectionalIcon";
import { SwapText } from "@/components/site/motion";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/cn";

// The pieces every step of the booking wizard is built from, as in the Figma's wizard components.

// The question: a copper eyebrow, the serif question, and a line of help.
export function StepHeading({
  eyebrow,
  title,
  body,
}: {
  eyebrow: ReactNode;
  title: ReactNode;
  body?: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3.5">
      <p className="text-sm font-medium text-accent">{eyebrow}</p>
      <h1 className="max-w-150 font-display text-[34px] leading-10 tracking-tight text-foreground md:text-5xl md:leading-14">
        {title}
      </h1>
      {body && (
        <p className="-mt-1.5 max-w-140 text-[15px] leading-6 text-muted md:text-base md:leading-7">
          {body}
        </p>
      )}
    </div>
  );
}

// Back and Continue under the inputs. Continue submits the step's form, so Enter works in any field.
export function StepActions({
  onBack,
  continueLabel,
  busy = false,
  disabled = false,
}: {
  onBack?: () => void;
  continueLabel?: ReactNode;
  busy?: boolean;
  disabled?: boolean;
}) {
  const t = useTranslations("site.book");
  return (
    <div className="flex items-center gap-3">
      {onBack && (
        <Button variant="secondary" onClick={onBack} className="h-11 rounded-[10px] px-5">
          {t("back")}
        </Button>
      )}
      <Button
        type="submit"
        loading={busy}
        disabled={disabled}
        className="h-11 flex-1 rounded-[10px] px-5 md:flex-none"
      >
        {continueLabel ?? t("continue")}
        {!busy && <DirectionalIcon icon={IconArrowRight} className="size-4.5" />}
      </Button>
    </div>
  );
}

// A choice as a card: an icon in a soft box, a title and a line, something at the end (a price), and a radio. Chosen, it
// turns maroon-edged on the soft maroon. The cards of one question sit in a radiogroup.
export function OptionCard({
  icon: Icon,
  title,
  description,
  meta,
  metaHint,
  selected,
  disabled = false,
  onSelect,
}: {
  icon: React.ComponentType<{ className?: string; stroke?: number; "aria-hidden"?: boolean }>;
  title: ReactNode;
  description?: ReactNode;
  meta?: ReactNode;
  metaHint?: ReactNode;
  selected: boolean;
  disabled?: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      disabled={disabled}
      onClick={onSelect}
      className={cn(
        "flex w-full items-center gap-4 rounded-2xl border px-4 py-4 text-start transition-[color,background-color,border-color,scale] duration-200 active:scale-[0.99] md:px-5 md:py-4.5",
        "focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background focus-visible:outline-none",
        "disabled:cursor-not-allowed disabled:opacity-50",
        selected ? "border-primary bg-primary-soft" : "border-border bg-surface hover:border-input",
      )}
    >
      <span
        className={cn(
          "flex size-12 shrink-0 items-center justify-center rounded-xl transition-colors duration-200",
          selected ? "bg-surface text-primary" : "bg-accent-soft text-accent",
        )}
      >
        <Icon aria-hidden className="size-6" stroke={1.5} />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-base font-semibold text-foreground">{title}</span>
        {description && <span className="text-sm text-muted">{description}</span>}
      </span>
      {meta && (
        <span className="flex shrink-0 flex-col items-end">
          <span className="text-base font-semibold text-foreground">{meta}</span>
          {/* The hint's line is kept even when empty, so a price and "on request" sit at the same height. */}
          <span className="text-xs text-muted">{metaHint ?? "\u00a0"}</span>
        </span>
      )}
      <span
        aria-hidden
        className={cn(
          "flex size-5.5 shrink-0 items-center justify-center rounded-full border-[1.5px] bg-surface transition-colors duration-200",
          selected ? "border-primary" : "border-input",
        )}
      >
        <AnimatePresence initial={false}>
          {selected && (
            <motion.span
              className="size-2.5 rounded-full bg-primary"
              initial={{ scale: 0 }}
              animate={{ scale: 1, transition: { type: "spring", stiffness: 500, damping: 28 } }}
              exit={{ scale: 0, transition: { duration: 0.1 } }}
            />
          )}
        </AnimatePresence>
      </span>
    </button>
  );
}

// A row with a count and − / + buttons: passengers, bags.
export function CounterRow({
  icon: Icon,
  label,
  hint,
  value,
  min = 0,
  max = 50,
  onChange,
}: {
  icon: React.ComponentType<{ className?: string; stroke?: number; "aria-hidden"?: boolean }>;
  label: string;
  hint?: string;
  value: number;
  min?: number;
  max?: number;
  onChange: (value: number) => void;
}) {
  const t = useTranslations("site.book");
  return (
    <div className="flex items-center gap-3.5 py-3.5">
      <Icon aria-hidden className="size-5 shrink-0 text-muted" stroke={1.75} />
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="text-sm font-medium text-foreground">{label}</span>
        {hint && <span className="text-xs text-muted">{hint}</span>}
      </div>
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={() => onChange(Math.max(min, value - 1))}
          disabled={value <= min}
          aria-label={t("fewer", { label })}
          className="flex size-8 items-center justify-center rounded-full border border-input bg-surface text-foreground transition-colors hover:bg-hover focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-40"
        >
          <IconMinus aria-hidden className="size-4" stroke={2} />
        </button>
        <output
          aria-live="polite"
          className="w-6 overflow-hidden text-center text-base font-semibold tabular-nums"
        >
          <SwapText value={value} />
        </output>
        <button
          type="button"
          onClick={() => onChange(Math.min(max, value + 1))}
          disabled={value >= max}
          aria-label={t("more", { label })}
          className="flex size-8 items-center justify-center rounded-full border border-input bg-surface text-foreground transition-colors hover:bg-hover focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-40"
        >
          <IconPlus aria-hidden className="size-4" stroke={2} />
        </button>
      </div>
    </div>
  );
}

// A soft card holding a step's counters, one per row.
export function CounterCard({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-col divide-y divide-border rounded-2xl border border-border bg-surface px-4 md:px-5">
      {children}
    </div>
  );
}
