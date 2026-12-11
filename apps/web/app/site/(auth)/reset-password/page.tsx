import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { ResetPassword } from "@/components/site/auth/PasswordReset";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("site.auth.reset");
  return { title: t("resetPageTitle"), robots: { index: false } };
}

export default function Page() {
  return <ResetPassword />;
}
