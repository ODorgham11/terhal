"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  IconArrowRight,
  IconBrandWhatsapp,
  IconSteeringWheel,
  IconClockHour4,
  IconFlag,
  IconMapPin,
  IconShieldCheck,
} from "@tabler/icons-react";
import { DirectionalIcon } from "@/components/DirectionalIcon";
import { useGuestCodes } from "@/components/providers/GuestCodes";
import { Button } from "@/components/ui/Button";
import { siteRoutes } from "@/lib/session/routes";
import { useBookingDraft } from "../booking/draft";
import { PlacePicker } from "../booking/PlacePicker";

// The booking box over the hero's lower edge: where from and where to, then the wizard takes over with both answered.
// On a phone it asks only for the pickup, as in the Figma.
export function HomeBookingBox() {
  const t = useTranslations("site.home.box");
  // Only promised when it's true for everyone: a guest whose code is emailed gets the driver's details by email too.
  const whatsapp = useGuestCodes() === "WHATSAPP";
  const router = useRouter();
  const [draft, update] = useBookingDraft();

  const start = () => router.push(siteRoutes.book);

  return (
    <div className="flex flex-col gap-5 rounded-[20px] bg-surface px-5 pt-6 pb-6 shadow-lift md:px-8 md:pb-7">
      <p className="font-display text-2xl tracking-tight text-foreground md:hidden">
        {t("mobileTitle")}
      </p>
      <div className="flex flex-col gap-3 md:flex-row md:items-stretch md:gap-0 md:rounded-[14px] md:border md:border-input md:pe-2">
        <Cell icon={IconMapPin} label={t("from")}>
          <PlacePicker
            value={draft.pickup}
            onChange={(pickup) => update({ pickup })}
            placeholder={t("fromPlaceholder")}
            label={t("from")}
            bare
          />
        </Cell>
        <span aria-hidden className="hidden w-px self-center bg-border md:block md:h-10" />
        <Cell icon={IconFlag} label={t("to")} className="hidden md:flex">
          <PlacePicker
            value={draft.dropoff}
            onChange={(dropoff) => update({ dropoff })}
            placeholder={t("toPlaceholder")}
            label={t("to")}
            bare
          />
        </Cell>
        <Button
          size="lg"
          onClick={start}
          className="h-13 rounded-[10px] md:my-auto md:ms-2 md:min-w-44"
        >
          <span className="md:hidden">{t("start")}</span>
          <span className="hidden md:inline">{t("seePrices")}</span>
          <DirectionalIcon icon={IconArrowRight} className="size-5" />
        </Button>
      </div>
      <ul className="flex flex-col gap-2 text-sm text-muted md:flex-row md:flex-wrap md:gap-5">
        {[
          { icon: IconShieldCheck, text: t("fixedPrice") },
          { icon: IconClockHour4, text: t("freeCancellation") },
          whatsapp
            ? { icon: IconBrandWhatsapp, text: t("whatsapp") }
            : { icon: IconSteeringWheel, text: t("whatsappPlain") },
        ].map(({ icon: Icon, text }) => (
          <li key={text} className="flex items-center gap-2">
            <Icon aria-hidden className="size-4 text-success" stroke={1.75} />
            {text}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Cell({
  icon: Icon,
  label,
  className = "flex",
  children,
}: {
  icon: typeof IconMapPin;
  label: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div
      className={`${className} min-w-0 flex-1 flex-col rounded-xl border border-input md:rounded-none md:border-0 md:ps-2`}
    >
      <span
        aria-hidden
        className="hidden items-center gap-2 ps-4 pt-2.5 text-xs font-medium text-muted md:flex"
      >
        <Icon className="size-4 text-accent" stroke={1.75} />
        {label}
      </span>
      {children}
    </div>
  );
}
