import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { SignUp } from "@/components/site/auth/SignUp";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("site.auth.signUp");
  return { title: t("pageTitle"), robots: { index: false } };
}

export default function Page() {
  return <SignUp />;
}
