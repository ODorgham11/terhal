"use client";

import type { ReactNode } from "react";
import Image, { type StaticImageData } from "next/image";
import { useTranslations } from "next-intl";
import { IconArrowRight } from "@tabler/icons-react";
import corniche from "@/assets/site/corniche.jpg";
import { DirectionalIcon } from "@/components/DirectionalIcon";
import { Reveal, Settle, StepTransition } from "@/components/site/motion";
import { SiteLogo } from "@/components/site/SiteHeader";
import { Button } from "@/components/ui/Button";

// The customer's sign-in pages: the form on the ivory half, one question at a time, and a photo with a line from a
// customer on the other half (hidden on a phone). `corner` sits across from the logo: a link, or the step. With `step`
// (and its `position` in the flow), changing steps slides like the booking wizard's questions.
export function AuthFrame({
  corner,
  footer,
  photo = corniche,
  step,
  position = 0,
  children,
}: {
  corner?: ReactNode;
  footer?: ReactNode;
  photo?: StaticImageData;
  step?: string;
  position?: number;
  children: ReactNode;
}) {
  const t = useTranslations("site.auth");
  return (
    <div className="flex min-h-dvh bg-background">
      <div className="flex min-w-0 flex-1 flex-col px-5 py-6 md:px-14 md:py-8 xl:px-26">
        <div className="flex items-center justify-between gap-4">
          <SiteLogo />
          <div className="text-sm font-medium text-muted">{corner}</div>
        </div>
        <main className="flex flex-1 flex-col justify-center py-12">
          <div className="w-full max-w-105">
            {step === undefined ? (
              children
            ) : (
              <StepTransition step={step} position={position}>
                {children}
              </StepTransition>
            )}
          </div>
        </main>
        {footer && <div className="text-sm text-muted">{footer}</div>}
      </div>
      <div className="relative hidden w-[42%] shrink-0 overflow-hidden lg:block">
        <Settle className="absolute inset-0">
          <Image
            src={photo}
            alt=""
            fill
            priority
            placeholder="blur"
            sizes="42vw"
            className="object-cover"
          />
        </Settle>
        <div
          aria-hidden
          className="absolute inset-0 bg-linear-to-b from-transparent via-transparent via-50% to-[#17080d]/85"
        />
        <Reveal delay={0.3} className="absolute inset-x-12 bottom-12">
          <figure className="flex flex-col gap-2 text-white">
            <blockquote className="font-display text-[28px] leading-9 font-light">
              {t("quote")}
            </blockquote>
            <figcaption className="text-sm text-white/80">{t("quoteBy")}</figcaption>
          </figure>
        </Reveal>
      </div>
    </div>
  );
}

// The question on an auth page: a copper line above (the step, or what's known so far), the serif title, and help.
export function AuthHeading({
  eyebrow,
  title,
  body,
}: {
  eyebrow?: ReactNode;
  title: ReactNode;
  body?: ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-col gap-2.5">
      {eyebrow && <p className="text-sm font-medium text-accent">{eyebrow}</p>}
      <h1 className="font-display text-[34px] leading-10 tracking-tight md:text-[40px] md:leading-12">
        {title}
      </h1>
      {body && <p className="text-base text-muted">{body}</p>}
    </div>
  );
}

// Back (when there's a step to go back to) and the step's submit button.
export function AuthActions({
  onBack,
  label,
  busy,
}: {
  onBack?: () => void;
  label: ReactNode;
  busy?: boolean;
}) {
  const t = useTranslations("site.auth");
  return (
    <div className="mt-2 flex items-center gap-3">
      {onBack && (
        <Button variant="secondary" onClick={onBack} className="h-11">
          {t("back")}
        </Button>
      )}
      <Button type="submit" loading={busy} className="h-11">
        {label}
        {!busy && <DirectionalIcon icon={IconArrowRight} className="size-4.5" />}
      </Button>
    </div>
  );
}
