"use client";

import { useFormatter } from "next-intl";

// The site's dates and prices, on Cairo time (the formatter's time zone, set in i18n/request.ts).
export function useSiteFormat() {
  const format = useFormatter();
  return {
    // EGP 1,250
    price: (amount: string | number) =>
      format.number(Number(amount), {
        style: "currency",
        currency: "EGP",
        maximumFractionDigits: 0,
      }),
    // Fri 12 Dec · 14:30
    when: (instant: Date | string) => {
      const at = new Date(instant);
      return `${format.dateTime(at, { weekday: "short", day: "numeric", month: "short" })} · ${format.dateTime(at, { hour: "numeric", minute: "2-digit" })}`;
    },
    // Friday 12 December, 14:30
    longWhen: (instant: Date | string) =>
      format.dateTime(new Date(instant), {
        weekday: "long",
        day: "numeric",
        month: "long",
        hour: "numeric",
        minute: "2-digit",
      }),
    // Thu 4 Dec
    day: (instant: Date | string) =>
      format.dateTime(new Date(instant), { weekday: "short", day: "numeric", month: "short" }),
    // 14:30
    time: (instant: Date | string) =>
      format.dateTime(new Date(instant), { hour: "numeric", minute: "2-digit" }),
    // Dec, 12
    month: (instant: Date | string) => format.dateTime(new Date(instant), { month: "short" }),
    dayOfMonth: (instant: Date | string) => format.dateTime(new Date(instant), { day: "numeric" }),
  };
}
