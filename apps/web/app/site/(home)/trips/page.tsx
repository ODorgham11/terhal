import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { TripList } from "@/components/site/trips/TripList";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("site.trips");
  return { title: t("title"), robots: { index: false } };
}

export default function TripsPage() {
  return <TripList />;
}
