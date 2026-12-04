"use client";

import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { ContentSkeleton } from "@/components/staff/StaffShellSkeleton";

// Shown inside the frame the moment a page is opened, while the server renders it: with it, Next prefetches each link
// up to here, so a sidebar click changes the screen at once instead of waiting on the server.
export default function Loading() {
  const t = useTranslations("common.ui");
  return (
    <div className="contents" role="status" aria-busy>
      <span className="sr-only">{t("loading")}</span>
      <ContentSkeleton overview={usePathname() === "/"} />
    </div>
  );
}
