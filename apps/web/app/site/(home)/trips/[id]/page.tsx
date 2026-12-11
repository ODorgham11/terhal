import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { TripDetail } from "@/components/site/trips/TripDetail";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("site.trip");
  return { title: t("pageTitle"), robots: { index: false } };
}

export default async function TripPage({ params }: PageProps<"/site/trips/[id]">) {
  const { id } = await params;
  return <TripDetail id={id} />;
}
