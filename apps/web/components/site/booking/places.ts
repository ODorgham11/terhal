"use client";

import { useCallback, useMemo } from "react";
import { useLocale } from "next-intl";
import { useQuery } from "@tanstack/react-query";
import { normalizeSearch, type Pin } from "@terhal/contracts";
import { call, siteApi } from "@/lib/api";
import type { PlaceChoice } from "./draft";

type Named = { nameEn: string; nameAr: string };

// A name in the page's language.
export function useLocalName() {
  const locale = useLocale();
  return useCallback((named: Named) => (locale === "ar" ? named.nameAr : named.nameEn), [locale]);
}

// "San Stefano, Alexandria": a place with the one it sits in, in the page's language.
export function usePlaceLabel() {
  const locale = useLocale();
  return useCallback(
    (place: PlaceChoice) => {
      const name = locale === "ar" ? place.nameAr : place.nameEn;
      const parent = locale === "ar" ? place.parentAr : place.parentEn;
      return parent ? `${name}${locale === "ar" ? "، " : ", "}${parent}` : name;
    },
    [locale],
  );
}

type Searchable = PlaceChoice & { locality: "DISTRICT" | "AREA"; haystack: string };

// The live location tree, searched in the browser: the API serves it whole (and cached) for exactly this. Only districts
// and areas with a centre can be booked from the site; governorates are too big to send a driver to.
export function usePlaceSearch(text: string) {
  const tree = useQuery({
    queryKey: ["site", "locations"],
    queryFn: () => call(siteApi.locations.$get({ header: {} })),
    staleTime: 10 * 60 * 1000,
  });

  const places = useMemo<Searchable[]>(() => {
    const data = tree.data?.data ?? [];
    const byId = new Map(data.map((location) => [location.id, location]));
    return data.flatMap((location) => {
      if (location.locality === "GOVERNORATE" || !location.center) return [];
      const parent = location.parentId ? byId.get(location.parentId) : undefined;
      return [
        {
          id: location.id,
          nameEn: location.nameEn,
          nameAr: location.nameAr,
          parentEn: parent?.nameEn ?? null,
          parentAr: parent?.nameAr ?? null,
          pin: { latitude: location.center.latitude, longitude: location.center.longitude },
          locality: location.locality,
          haystack: normalizeSearch(
            [location.nameEn, location.nameAr, parent?.nameEn, parent?.nameAr].join(" "),
          ),
        },
      ];
    });
  }, [tree.data]);

  const results = useMemo(() => {
    const words = normalizeSearch(text).split(" ").filter(Boolean);
    if (words.length === 0) return [];
    return places
      .filter((place) => words.every((word) => place.haystack.includes(word)))
      .sort((a, b) => {
        // Names that start with what was typed first, then areas (more precise) before districts.
        const starts = (place: Searchable) =>
          normalizeSearch(`${place.nameEn} ${place.nameAr}`)
            .split(" ")
            .some((part) => part.startsWith(words[0] ?? ""))
            ? 0
            : 1;
        return (
          starts(a) - starts(b) || (a.locality === b.locality ? 0 : a.locality === "AREA" ? -1 : 1)
        );
      })
      .slice(0, 8);
  }, [places, text]);

  return { results, loading: tree.isPending, error: tree.isError };
}

// Where the customer is now, named after the place that covers it. Rejects when the browser won't tell, and resolves
// null when Terhal doesn't serve that spot.
export async function locateMe(): Promise<PlaceChoice | null> {
  const position = await new Promise<GeolocationPosition>((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(resolve, reject, {
      enableHighAccuracy: true,
      timeout: 10_000,
    });
  });
  const pin: Pin = {
    latitude: Number(position.coords.latitude.toFixed(6)),
    longitude: Number(position.coords.longitude.toFixed(6)),
  };
  const coverage = await call(
    siteApi.locations.coverage.$get({
      query: { latitude: String(pin.latitude), longitude: String(pin.longitude) },
    }),
  );
  if (!coverage.covered || !coverage.location) return null;
  const parent = coverage.location.ancestors.at(-1);
  return {
    id: coverage.location.id,
    nameEn: coverage.location.nameEn,
    nameAr: coverage.location.nameAr,
    parentEn: parent?.nameEn ?? null,
    parentAr: parent?.nameAr ?? null,
    pin,
  };
}
