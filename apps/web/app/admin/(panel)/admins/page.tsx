import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { AdminsScreen } from "@/components/admin/admins/AdminsScreen";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("admin.admins");
  return { title: t("title") };
}

export default function Page() {
  return <AdminsScreen />;
}
