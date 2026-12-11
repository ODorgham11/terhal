import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { Account } from "@/components/site/account/Account";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("site.account");
  return { title: t("title"), robots: { index: false } };
}

export default function AccountPage() {
  return <Account />;
}
