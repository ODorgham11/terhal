"use client";

import { useTranslations } from "next-intl";
import type { TripStatus } from "@terhal/contracts";
import { Badge, type BadgeTone } from "@/components/ui/Badge";

// A trip's status as the customer sees it: the driver's report is staff business, so a trip waiting for one reads as
// completed. Colours follow the Figma's "Trip status" component.
const tones: Record<TripStatus, BadgeTone> = {
  PENDING: "warning",
  CONFIRMED: "info",
  IN_PROGRESS: "primary",
  AWAITING_REPORT: "success",
  COMPLETED: "success",
  CANCELLED: "danger",
};

export function SiteStatusBadge({ status, className }: { status: TripStatus; className?: string }) {
  const t = useTranslations("site.status");
  return (
    <Badge tone={tones[status]} dot className={className}>
      {t(status)}
    </Badge>
  );
}
