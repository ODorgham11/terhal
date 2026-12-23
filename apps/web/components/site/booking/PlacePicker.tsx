"use client";

import { useId, useState } from "react";
import { useTranslations } from "next-intl";
import { AnimatePresence, motion } from "motion/react";
import {
  IconBuildingCommunity,
  IconCurrentLocation,
  IconMap,
  IconMapPin,
  IconSearch,
  IconX,
} from "@tabler/icons-react";
import { settle } from "@/components/site/motion";
import { Spinner } from "@/components/ui/Spinner";
import { cn } from "@/lib/cn";
import type { PlaceChoice } from "./draft";
import { locateMe, useLocalName, usePlaceLabel, usePlaceSearch } from "./places";

type PlacePickerProps = {
  value: PlaceChoice | null;
  onChange: (place: PlaceChoice | null) => void;
  placeholder: string;
  // Names the field for screen readers when no <Field> label does.
  label?: string;
  // Offer "use my location" under the field (the pickup, not the drop-off).
  locate?: boolean;
  autoFocus?: boolean;
  id?: string;
  className?: string;
  // The home page's compact look: no border of its own, as one cell of the booking box.
  bare?: boolean;
};

// What a result is, under its name.
const localities = {
  GOVERNORATE: { icon: IconMap, label: "wholeGovernorate" },
  DISTRICT: { icon: IconBuildingCommunity, label: "district" },
  AREA: { icon: IconMapPin, label: "area" },
} as const;

// Search the places Terhal serves and pick one: a combobox, so arrow keys and Enter work. The list opens under the field
// as the customer types: it drops open, its rows fade in, the highlight slides between them, and a pick settles into the
// field with its pin.
export function PlacePicker({
  value,
  onChange,
  placeholder,
  label: ariaLabel,
  locate = false,
  autoFocus,
  id,
  className,
  bare = false,
}: PlacePickerProps) {
  const t = useTranslations("site.place");
  const name = useLocalName();
  const label = usePlaceLabel();
  const listId = useId();
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [locating, setLocating] = useState(false);
  const [locateError, setLocateError] = useState<string | null>(null);
  const { results, loading } = usePlaceSearch(text);
  const showList = open && text.trim().length > 0;

  const pick = (place: PlaceChoice) => {
    onChange(place);
    setText("");
    setOpen(false);
  };

  const locateHere = async () => {
    setLocateError(null);
    setLocating(true);
    try {
      const place = await locateMe();
      if (place) pick(place);
      else setLocateError(t("notCovered"));
    } catch {
      setLocateError(t("locateFailed"));
    } finally {
      setLocating(false);
    }
  };

  const shell = cn(
    "flex h-13 items-center gap-3 px-4 text-base",
    !bare &&
      "rounded-xl border bg-surface transition-colors focus-within:border-primary focus-within:ring-3 focus-within:ring-primary/10",
    !bare && "border-input",
  );

  return (
    <div className={cn("relative flex flex-col gap-3", className)}>
      <AnimatePresence mode="popLayout" initial={false}>
        {value ? (
          <motion.div
            key={`chosen-${value.id}`}
            className={shell}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0, transition: { duration: 0.3, ease: settle } }}
            exit={{ opacity: 0, y: -6, transition: { duration: 0.15 } }}
          >
            {/* The pin drops in on the chosen place. */}
            <motion.span
              className="flex shrink-0"
              initial={{ scale: 0.3, y: -6 }}
              animate={{
                scale: 1,
                y: 0,
                transition: { type: "spring", stiffness: 520, damping: 20, delay: 0.05 },
              }}
            >
              <IconMapPin aria-hidden className="size-5 text-accent" stroke={1.75} />
            </motion.span>
            <span className="min-w-0 flex-1 truncate text-foreground">{label(value)}</span>
            <button
              type="button"
              onClick={() => onChange(null)}
              aria-label={t("clear")}
              className="rounded p-1 text-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              <IconX aria-hidden className="size-4" stroke={1.75} />
            </button>
          </motion.div>
        ) : (
          <motion.div
            key="search"
            className={shell}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0, transition: { duration: 0.3, ease: settle } }}
            exit={{ opacity: 0, y: -6, transition: { duration: 0.15 } }}
          >
            <IconSearch aria-hidden className="size-5 shrink-0 text-muted" stroke={1.75} />
            <input
              id={id}
              role="combobox"
              aria-label={ariaLabel}
              aria-expanded={showList}
              aria-controls={listId}
              aria-autocomplete="list"
              autoComplete="off"
              autoFocus={autoFocus}
              value={text}
              placeholder={placeholder}
              className="min-w-0 flex-1 bg-transparent text-foreground outline-none placeholder:text-muted"
              onChange={(event) => {
                setText(event.target.value);
                setOpen(true);
                setActive(0);
              }}
              onFocus={() => setOpen(true)}
              onBlur={() => setTimeout(() => setOpen(false), 150)}
              onKeyDown={(event) => {
                if (event.key === "ArrowDown") {
                  event.preventDefault();
                  setActive((index) => Math.min(index + 1, results.length - 1));
                } else if (event.key === "ArrowUp") {
                  event.preventDefault();
                  setActive((index) => Math.max(index - 1, 0));
                } else if (event.key === "Enter" && results[active]) {
                  event.preventDefault();
                  pick(results[active]);
                } else if (event.key === "Escape") {
                  setOpen(false);
                }
              }}
            />
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {showList && !value && (
          <motion.ul
            id={listId}
            role="listbox"
            className="absolute inset-x-0 top-14 z-30 max-h-80 origin-top overflow-y-auto rounded-xl border border-border bg-surface p-1.5 shadow-lift"
            initial={{ opacity: 0, y: -6, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1, transition: { duration: 0.22, ease: settle } }}
            exit={{ opacity: 0, y: -4, scale: 0.98, transition: { duration: 0.12 } }}
          >
            {loading ? (
              <li className="px-3 py-2.5 text-sm text-muted">{t("searching")}</li>
            ) : results.length === 0 ? (
              <li className="px-3 py-2.5 text-sm text-muted">{t("noResults")}</li>
            ) : (
              results.map((place, index) => {
                const { icon: Icon, label: kind } = localities[place.locality];
                return (
                  <motion.li
                    key={place.id}
                    role="option"
                    aria-selected={index === active}
                    onMouseDown={(event) => {
                      event.preventDefault();
                      pick(place);
                    }}
                    onMouseEnter={() => setActive(index)}
                    className="relative flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2.5"
                    initial={{ opacity: 0, y: 4 }}
                    animate={{
                      opacity: 1,
                      y: 0,
                      transition: {
                        duration: 0.24,
                        ease: settle,
                        delay: Math.min(index, 6) * 0.025,
                      },
                    }}
                  >
                    {/* The highlight slides from row to row. */}
                    {index === active && (
                      <motion.span
                        layoutId={`${listId}-active`}
                        className="absolute inset-0 rounded-lg bg-hover"
                        transition={{ type: "spring", stiffness: 600, damping: 40 }}
                      />
                    )}
                    <span className="relative flex size-9 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent">
                      <Icon aria-hidden className="size-4.5" stroke={1.75} />
                    </span>
                    <span className="relative flex min-w-0 flex-col">
                      <span className="truncate text-sm font-medium text-foreground">
                        {name(place)}
                      </span>
                      <span className="truncate text-xs text-muted">
                        {t(kind)}
                        {place.parentEn &&
                          ` · ${name({ nameEn: place.parentEn, nameAr: place.parentAr ?? place.parentEn })}`}
                      </span>
                    </span>
                  </motion.li>
                );
              })
            )}
          </motion.ul>
        )}
      </AnimatePresence>

      {locate && !value && (
        <div className="flex flex-col gap-1">
          <button
            type="button"
            onClick={() => void locateHere()}
            disabled={locating}
            className="flex items-center gap-1.5 self-start rounded-sm text-sm font-medium text-primary hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-60"
          >
            {locating ? (
              <Spinner label={null} />
            ) : (
              <IconCurrentLocation aria-hidden className="size-4" stroke={1.75} />
            )}
            {t("useMyLocation")}
          </button>
          <AnimatePresence>
            {locateError && (
              <motion.p
                className="text-sm text-danger"
                initial={{ opacity: 0, y: -4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
              >
                {locateError}
              </motion.p>
            )}
          </AnimatePresence>
        </div>
      )}
    </div>
  );
}
