import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { ForgotPassword } from "@/components/site/auth/PasswordReset";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("site.auth.reset");
  return { title: t("forgotPageTitle"), robots: { index: false } };
}

export default function Page() {
  return <ForgotPassword />;
}
