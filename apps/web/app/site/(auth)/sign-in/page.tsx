import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { SignIn } from "@/components/site/auth/SignIn";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("site.auth.signIn");
  return { title: t("pageTitle"), robots: { index: false } };
}

export default function Page() {
  return <SignIn />;
}
