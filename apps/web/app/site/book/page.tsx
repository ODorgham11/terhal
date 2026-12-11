import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { BookingWizard } from "@/components/site/booking/BookingWizard";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("site.book");
  return { title: t("pageTitle"), robots: { index: false } };
}

// The booking wizard, in a frame of its own: the logo, the step and a way out, without the site's navigation.
export default function BookPage() {
  return <BookingWizard />;
}
