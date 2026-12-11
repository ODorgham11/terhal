import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { BookingWizard } from "@/components/site/booking/BookingWizard";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("site.book");
  // Indexed, and in the sitemap: "book a car" is a page people search for. Its answers live in memory, so the address
  // carries nothing private.
  return { title: t("pageTitle") };
}

// The booking wizard, in a frame of its own: the logo, the step and a way out, without the site's navigation.
export default function BookPage() {
  return <BookingWizard />;
}
