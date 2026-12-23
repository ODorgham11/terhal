"use client";

import { useCallback, useMemo } from "react";
import { useFormatter, useLocale } from "next-intl";
import { useQuery } from "@tanstack/react-query";
import { normalizeSearch, type Locality, type Pin } from "@terhal/contracts";
import { call, siteApi } from "@/lib/api";
import { wholeGovernorates, type BookingDraft, type PlaceChoice } from "./draft";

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

// "Alexandria", or "Alexandria and Cairo": the whole governorates the trip starts or ends in, whose exact address the
// notes have to give. Null when neither end is one.
export function useGovernorateNames(draft: BookingDraft) {
  const name = useLocalName();
  const format = useFormatter();
  const names = wholeGovernorates(draft).map(name);
  return names.length > 0 ? format.list(names) : null;
}

type Searchable = PlaceChoice & { locality: Locality; haystack: string };

// The live location tree, searched in the browser: the API serves it whole (and cached) for exactly this. Districts
// and areas are booked by their centre. Of the governorates, only the flexible ones can be booked, as a whole: the pin
// names them, and the exact address goes in the notes.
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
      const point = location.locality === "GOVERNORATE" ? location.pin : location.center;
      if (!point || (location.locality === "GOVERNORATE" && !location.flexible)) return [];
      const parent = location.parentId ? byId.get(location.parentId) : undefined;
      return [
        {
          id: location.id,
          nameEn: location.nameEn,
          nameAr: location.nameAr,
          parentEn: parent?.nameEn ?? null,
          parentAr: parent?.nameAr ?? null,
          pin: {
            latitude: point.latitude,
            longitude: point.longitude,
            ...(location.locality === "GOVERNORATE" && { locationId: location.id }),
          },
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
        // A governorate first (it's only here when its own name matches, and mustn't be cut off below its districts),
        // then names that start with what was typed, then areas (more precise) before districts.
        const within = (place: Searchable) => (place.locality === "GOVERNORATE" ? 0 : 1);
        const starts = (place: Searchable) =>
          normalizeSearch(`${place.nameEn} ${place.nameAr}`)
            .split(" ")
            .some((part) => part.startsWith(words[0] ?? ""))
            ? 0
            : 1;
        return (
          within(a) - within(b) ||
          starts(a) - starts(b) ||
          (a.locality === b.locality ? 0 : a.locality === "AREA" ? -1 : 1)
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
