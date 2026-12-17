import Image from "next/image";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { IconBrandWhatsapp, IconMail, IconPhone } from "@tabler/icons-react";
import logo from "@/assets/logo.png";
import { contact, displayPhone, operator } from "@/lib/contact";
import { siteRoutes } from "@/lib/session/routes";
import { whatsappLink } from "@/lib/whatsapp";

// The marketing footer on the deep maroon: the logo on an ivory chip, the site's links and how to reach Terhal. Links
// without a page of their own yet go to the home page's sections.
// `whatsapp` is false before launch (PRELAUNCH): the WhatsApp number is left out.
export function SiteFooter({ whatsapp }: { whatsapp: boolean }) {
  const t = useTranslations("site.footer");
  const site = useTranslations("site");
  const locale = useLocale();

  const columns = [
    {
      title: t("company"),
      links: [
        { label: t("about"), href: "/#services" },
        { label: t("companies"), href: "/#companies" },
      ],
    },
    {
      title: t("help"),
      links: [
        { label: t("myTrips"), href: siteRoutes.trips },
        { label: t("cancellation"), href: "/#how" },
      ],
    },
  ];

  return (
    <footer id="help" className="bg-primary-deep text-white">
      <div className="mx-auto flex w-full max-w-7xl flex-col gap-10 px-5 py-14 md:px-10 md:py-16 xl:px-20">
        <div className="grid gap-10 sm:grid-cols-2 lg:grid-cols-[1.4fr_1fr_1fr_1.2fr]">
          <div className="flex flex-col gap-4">
            <span className="self-start rounded-xl bg-background px-3.5 py-2">
              <Image src={logo} alt={site("title")} className="h-7.5 w-27 object-contain" />
            </span>
            <p className="max-w-65 text-sm text-white/70">{t("tagline")}</p>
          </div>
          {columns.map((column) => (
            <div key={column.title} className="flex flex-col gap-3 text-sm">
              <p className="font-medium">{column.title}</p>
              {column.links.map((link) => (
                <Link
                  key={link.label}
                  href={link.href}
                  className="text-white/70 transition-colors hover:text-white"
                >
                  {link.label}
                </Link>
              ))}
            </div>
          ))}
          <div className="flex flex-col gap-3 text-sm">
            <p className="font-medium">{t("talk")}</p>
            <a
              href={`tel:${contact.phone}`}
              className="flex items-center gap-2 text-white/85 hover:text-white"
            >
              <IconPhone aria-hidden className="size-4" stroke={1.75} />
              <span dir="ltr">{displayPhone(contact.phone)}</span>
            </a>
            {whatsapp && (
              <a
                href={whatsappLink(contact.whatsapp)}
                target="_blank"
                rel="noreferrer"
                className="flex items-center gap-2 text-white/85 hover:text-white"
              >
                <IconBrandWhatsapp aria-hidden className="size-4" stroke={1.75} />
                <span dir="ltr">{displayPhone(contact.whatsapp)}</span>
              </a>
            )}
            <a
              href={`mailto:${contact.email}`}
              className="flex items-center gap-2 text-white/85 hover:text-white"
            >
              <IconMail aria-hidden className="size-4" stroke={1.75} />
              <span dir="ltr">{contact.email}</span>
            </a>
          </div>
        </div>
        {/* The legal operator, on a line of its own so Meta's business verification can find the exact name. */}
        <div className="flex flex-col gap-1 border-t border-white/15 pt-6 text-sm text-white/75">
          <p>
            {t("operatedBy")}{" "}
            <strong className="font-medium text-white" lang="ar">
              {operator.legalName}
            </strong>
            {locale !== "ar" && <span> ({t("latinName")})</span>}
          </p>
          <address className="not-italic">{t("address")}</address>
        </div>
        <div className="flex flex-wrap justify-between gap-2 text-xs text-white/60">
          <p>{t("rights", { year: new Date().getFullYear() })}</p>
          <p>{t("city")}</p>
        </div>
      </div>
    </footer>
  );
}
