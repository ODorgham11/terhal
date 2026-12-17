import type { Metadata } from "next";
import Image, { type StaticImageData } from "next/image";
import Link from "next/link";
import { headers } from "next/headers";
import { getLocale, getTranslations } from "next-intl/server";
import { IconArrowRight, IconAward, IconCar, IconCarSuv, IconStar } from "@tabler/icons-react";
import type { SiteTripClass } from "@terhal/contracts";
import airport from "@/assets/site/airport.jpg";
import corniche from "@/assets/site/corniche.jpg";
import interior from "@/assets/site/interior.jpg";
import { DirectionalIcon } from "@/components/DirectionalIcon";
import { JsonLd } from "@/components/site/JsonLd";
import { Reveal, Settle } from "@/components/site/motion";
import { HomeBookingBox } from "@/components/site/home/HomeBookingBox";
import { Button } from "@/components/ui/Button";
import { internalEndpoint } from "@/lib/api/server";
import { contact, operator } from "@/lib/contact";
import { siteRoutes } from "@/lib/session/routes";
import { originOf } from "@/lib/seo";
import { isPrelaunch } from "@/lib/prelaunch";
import { whatsappLink } from "@/lib/whatsapp";

export const metadata: Metadata = { alternates: { canonical: "/" } };

// The active classes, for the "choose your class" band. Cached for a few minutes; the band is left out when the API
// can't be reached rather than failing the home page.
async function tripClasses(): Promise<SiteTripClass[]> {
  try {
    const response = await fetch(`${internalEndpoint}/v1/site/trip-classes`, {
      next: { revalidate: 300 },
    });
    if (!response.ok) return [];
    return ((await response.json()) as { data: SiteTripClass[] }).data;
  } catch {
    return [];
  }
}

const classIcons = [IconCar, IconCarSuv, IconAward];

// The areas the testimonial band lists. Illustrative, like the testimonial itself.
const regions = [
  "alexandria",
  "cairo",
  "giza",
  "northCoast",
  "beheira",
  "matrouh",
  "redSea",
] as const;

function Eyebrow({ children }: { children: React.ReactNode }) {
  return <p className="text-sm font-medium text-accent">{children}</p>;
}

function Display({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return (
    <h2
      className={`font-display text-4xl leading-tight tracking-tight md:text-5xl md:leading-14 ${className}`}
    >
      {children}
    </h2>
  );
}

export default async function SiteHome() {
  const t = await getTranslations("site.home");
  const site = await getTranslations("site");
  const locale = await getLocale();
  const origin = originOf((await headers()).get("host"));
  const classes = await tripClasses();
  // Before launch there's no WhatsApp: what would be a chat is a phone call.
  const whatsapp = !(await isPrelaunch());
  const talk = whatsapp ? whatsappLink(contact.whatsapp) : `tel:${contact.phone}`;

  // Booking online is point to point, so a driver by the hour is arranged on WhatsApp (by phone before launch).
  const services: {
    key: "airport" | "city" | "hourly";
    image: StaticImageData;
    href: string;
    action: "book" | "ask";
  }[] = [
    { key: "airport", image: airport, href: siteRoutes.book, action: "book" },
    { key: "city", image: corniche, href: siteRoutes.book, action: "book" },
    { key: "hourly", image: interior, href: talk, action: "ask" },
  ];

  return (
    <main>
      {/* Who runs the site, for search results. */}
      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@type": "Organization",
          name: site("title"),
          url: origin,
          logo: `${origin}/icon.png`,
          description: site("description"),
          areaServed: "EG",
          legalName: operator.legalName,
          telephone: contact.phone,
          address: {
            "@type": "PostalAddress",
            streetAddress: operator.streetAddress,
            addressLocality: operator.addressLocality,
            postalCode: operator.postalCode,
            addressCountry: operator.addressCountry,
          },
        }}
      />

      {/* The hero: a photo of the Corniche at dusk, darkened toward the bottom so the copy reads. */}
      <section className="relative isolate overflow-hidden">
        <Settle className="absolute inset-0 -z-10">
          <Image
            src={corniche}
            alt=""
            priority
            placeholder="blur"
            sizes="100vw"
            className="size-full object-cover"
          />
        </Settle>
        <div
          aria-hidden
          className="absolute inset-0 -z-10 bg-linear-to-b from-[#17080d]/15 via-[#17080d]/35 via-55% to-[#17080d]/85"
        />
        <div className="mx-auto flex w-full max-w-7xl flex-col gap-5 px-5 pt-32 pb-40 text-white md:px-10 md:pt-32 md:pb-56 xl:px-20">
          <Reveal>
            <p className="flex items-center gap-2.5 text-sm font-medium">
              <span aria-hidden className="hidden h-px w-8 bg-accent md:block" />
              {t("hero.eyebrow")}
            </p>
          </Reveal>
          <Reveal delay={0.08}>
            <h1 className="max-w-140 font-display text-[44px] leading-[1.05] tracking-[-0.02em] md:text-[72px] md:leading-[76px]">
              {t("hero.title")}
            </h1>
          </Reveal>
          <Reveal delay={0.16}>
            <p className="max-w-130 text-base leading-7 md:text-lg">{t("hero.body")}</p>
          </Reveal>
        </div>
      </section>

      {/* The booking box, overlapping the hero's lower edge. */}
      <div className="relative z-10 mx-auto -mt-28 w-full max-w-7xl px-4 md:-mt-36 md:px-10 xl:px-20">
        <Reveal delay={0.28}>
          <HomeBookingBox />
        </Reveal>
      </div>

      <section
        id="services"
        className="mx-auto flex w-full max-w-7xl scroll-mt-20 flex-col gap-10 px-5 pt-16 pb-20 md:gap-12 md:px-10 md:pt-14 md:pb-24 xl:px-20"
      >
        <Reveal inView className="flex max-w-180 flex-col gap-3">
          <Eyebrow>{t("services.eyebrow")}</Eyebrow>
          <Display>{t("services.title")}</Display>
          <p className="max-w-155 text-lg leading-7 text-muted">{t("services.body")}</p>
        </Reveal>
        <div className="grid gap-10 md:grid-cols-3 md:gap-6">
          {services.map((service, index) => (
            <Reveal key={service.key} inView delay={index * 0.08}>
              {/* The card's link stretches over the whole card, so anywhere on it follows it. */}
              <article className="group relative flex flex-col gap-4 rounded-2xl has-[a:focus-visible]:ring-2 has-[a:focus-visible]:ring-ring has-[a:focus-visible]:ring-offset-4 has-[a:focus-visible]:ring-offset-background md:gap-5">
                <div className="overflow-hidden rounded-2xl">
                  <Image
                    src={service.image}
                    alt=""
                    placeholder="blur"
                    sizes="(min-width: 768px) 33vw, 100vw"
                    className="h-52 w-full object-cover transition-transform duration-700 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:scale-[1.04] md:h-75"
                  />
                </div>
                <h3 className="font-display text-2xl tracking-tight md:text-[32px] md:leading-10">
                  {t(`services.${service.key}.title`)}
                </h3>
                <p className="text-base leading-6 text-muted">
                  {t(`services.${service.key}.body`)}
                </p>
                <Link
                  href={service.href}
                  {...(service.action === "ask" &&
                    whatsapp && { target: "_blank", rel: "noreferrer" })}
                  className="flex items-center gap-1.5 self-start text-sm font-medium text-primary group-hover:underline after:absolute after:inset-0 after:content-[''] focus-visible:outline-none"
                >
                  {t(
                    service.action === "book"
                      ? "services.book"
                      : whatsapp
                        ? "services.ask"
                        : "services.askPlain",
                  )}
                  <DirectionalIcon icon={IconArrowRight} className="size-4" />
                </Link>
              </article>
            </Reveal>
          ))}
        </div>
      </section>

      {classes.length > 0 && (
        <section id="classes" className="scroll-mt-16 bg-primary-deep text-white">
          <div className="mx-auto flex w-full max-w-7xl flex-col gap-10 px-5 py-20 md:gap-12 md:px-10 md:py-24 xl:px-20">
            <Reveal inView className="flex max-w-180 flex-col gap-3">
              <Eyebrow>{t("classes.eyebrow")}</Eyebrow>
              <Display>{t("classes.title")}</Display>
            </Reveal>
            <div className="grid gap-4 md:grid-cols-3 md:gap-6">
              {classes.map((tripClass, index) => {
                const Icon = classIcons[index % classIcons.length] ?? IconCar;
                const description =
                  locale === "ar" ? tripClass.descriptionAr : tripClass.descriptionEn;
                return (
                  <Reveal key={tripClass.id} inView delay={index * 0.08} className="flex">
                    <article className="group relative flex flex-1 flex-col gap-5 rounded-[20px] border border-white/15 bg-white/5 p-7 transition-colors duration-300 hover:bg-white/8 has-[a:focus-visible]:ring-2 has-[a:focus-visible]:ring-white md:p-8">
                      <Icon aria-hidden className="size-8 text-accent" stroke={1.5} />
                      <h3 className="font-display text-[32px] leading-10 tracking-tight">
                        {locale === "ar" ? tripClass.nameAr : tripClass.nameEn}
                      </h3>
                      {description && (
                        <p className="text-base leading-6 text-white/75">{description}</p>
                      )}
                      <Link
                        href={siteRoutes.book}
                        className="mt-auto flex items-center gap-1.5 self-start border-t border-white/15 pt-5 text-sm font-medium text-white group-hover:underline after:absolute after:inset-0 after:rounded-[20px] after:content-[''] focus-visible:outline-none"
                      >
                        {t("classes.book")}
                        <DirectionalIcon icon={IconArrowRight} className="size-4" />
                      </Link>
                    </article>
                  </Reveal>
                );
              })}
            </div>
          </div>
        </section>
      )}

      <section
        id="how"
        className="mx-auto w-full max-w-7xl scroll-mt-16 px-5 py-20 md:px-10 md:py-24 xl:px-20"
      >
        <div className="flex flex-col gap-10 lg:flex-row lg:gap-20">
          <Reveal inView className="flex flex-col gap-3 lg:w-115 lg:shrink-0">
            <Eyebrow>{t("how.eyebrow")}</Eyebrow>
            <Display>{t("how.title")}</Display>
          </Reveal>
          <ol className="flex flex-1 flex-col">
            {(["where", "class", "meet"] as const).map((step, index) => (
              <Reveal
                as="li"
                key={step}
                inView
                delay={index * 0.1}
                className="flex gap-6 border-t border-border py-7 md:gap-8"
              >
                <span className="w-12 shrink-0 font-display text-[32px] leading-10 tracking-tight text-accent">
                  {String(index + 1).padStart(2, "0")}
                </span>
                <div className="flex flex-col gap-1.5">
                  <h3 className="text-xl font-semibold">{t(`how.${step}.title`)}</h3>
                  <p className="max-w-140 text-base leading-6 text-muted">
                    {step !== "meet"
                      ? t(`how.${step}.body`)
                      : t(whatsapp ? "how.meet.body" : "how.meet.bodyPlain")}
                  </p>
                </div>
              </Reveal>
            ))}
          </ol>
        </div>
      </section>

      <section className="bg-surface-muted">
        <Reveal inView>
          <figure className="mx-auto flex w-full max-w-7xl flex-col items-center gap-6 px-5 py-20 text-center md:px-10 md:py-24 xl:px-20">
            <IconStar aria-hidden className="size-6 fill-accent text-accent" stroke={1.5} />
            <blockquote className="max-w-215 font-display text-2xl leading-9 font-light md:text-[28px] md:leading-[38px]">
              {t("testimonial.quote")}
            </blockquote>
            <figcaption className="text-sm font-medium text-muted">
              {t("testimonial.by")}
            </figcaption>
            <ul
              aria-label={t("testimonial.regions")}
              className="flex flex-wrap justify-center gap-3 pt-6"
            >
              {regions.map((region) => (
                <li
                  key={region}
                  className="rounded-full border border-input bg-surface px-4 py-2 text-sm text-foreground"
                >
                  {t(`testimonial.region.${region}`)}
                </li>
              ))}
            </ul>
          </figure>
        </Reveal>
      </section>

      <section id="companies" className="scroll-mt-16 bg-primary text-white">
        <Reveal
          inView
          className="mx-auto flex w-full max-w-7xl flex-col items-start justify-between gap-6 px-5 py-16 md:flex-row md:items-center md:px-10 md:py-18 xl:px-20"
        >
          <div className="flex flex-col gap-2">
            <h2 className="font-display text-[28px] leading-9 tracking-tight md:text-[32px] md:leading-10">
              {t("companies.title")}
            </h2>
            <p className="text-lg leading-7 text-white/80">
              {t(whatsapp ? "companies.body" : "companies.bodyPlain")}
            </p>
          </div>
          <Button
            asChild
            size="lg"
            variant="secondary"
            className="border-0 bg-white text-primary hover:bg-white/90"
          >
            <a href={talk} {...(whatsapp && { target: "_blank", rel: "noreferrer" })}>
              {t(whatsapp ? "companies.action" : "companies.actionPlain")}
            </a>
          </Button>
        </Reveal>
      </section>
    </main>
  );
}
