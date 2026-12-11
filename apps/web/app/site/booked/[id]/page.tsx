import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { Booked } from "./Booked";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("site.booked");
  return { title: t("pageTitle"), robots: { index: false } };
}

// Where the wizard lands after booking: the trip's code and details.
export default async function BookedPage({ params }: PageProps<"/site/booked/[id]">) {
  const { id } = await params;
  return <Booked id={id} />;
}
