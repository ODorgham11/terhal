"use client";

import { holdBookingDraft } from "../draft";
import { useGuestCodes } from "@/components/providers/GuestCodes";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useQueryClient } from "@tanstack/react-query";
import { IconBrandWhatsapp, IconLock, IconMail, IconUser, IconUserPlus } from "@tabler/icons-react";
import { Email, GuestStart, Name } from "@terhal/contracts";
import { Alert } from "@/components/ui/Alert";
import { CodeInput } from "@/components/ui/CodeInput";
import { Field } from "@/components/ui/Field";
import { Input } from "@/components/ui/Input";
import { PhoneInput } from "@/components/ui/PhoneInput";
import { toast } from "@/components/ui/Toast";
import { call, siteApi, useErrorMessage } from "@/lib/api";
import { siteRoutes, withNext } from "@/lib/session/routes";
import { sessionKey } from "@/lib/session/sessions";
import { OptionCard, StepActions, StepHeading } from "../parts";
import { StepForm, type StepProps } from "./TripSteps";

// Where the sign-in and sign-up pages send the customer back to: the wizard's review.
const backToReview = "/book#review";

type HowTo = "signIn" | "signUp" | "guest";

// Signed out at the end of the questions: sign in, make an account, or go on as a guest (when that's offered). Signing in and signing up are
// pages of their own, which come back here; the draft waits in memory (holdBookingDraft).
export function HowToBookStep({ draft, update, next, back }: StepProps) {
  const t = useTranslations("site.book.account");
  const router = useRouter();
  const guestCodes = useGuestCodes();
  const guests = guestCodes !== null;
  const [choice, setChoice] = useState<HowTo | null>(
    guests && draft.bookAs === "guest" ? "guest" : null,
  );
  const [tried, setTried] = useState(false);

  const go = () => {
    if (!choice) return setTried(true);
    if (choice === "guest") {
      update({ bookAs: "guest" });
      return next();
    }
    // The answers wait in memory for the way back to review.
    holdBookingDraft();
    router.push(
      withNext(choice === "signIn" ? siteRoutes.signIn : siteRoutes.signUp, backToReview),
    );
  };

  return (
    <StepForm onSubmit={go}>
      <StepHeading
        eyebrow={t("eyebrow")}
        title={t("title")}
        body={t(!guests ? "bodyPlain" : guestCodes === "EMAIL" ? "bodyEmail" : "body")}
      />
      <div className="flex max-w-140 flex-col gap-3" role="radiogroup" aria-label={t("title")}>
        <OptionCard
          icon={IconLock}
          title={t("signIn")}
          description={t("signInHint")}
          selected={choice === "signIn"}
          onSelect={() => setChoice("signIn")}
        />
        <OptionCard
          icon={IconUserPlus}
          title={t("signUp")}
          description={t("signUpHint")}
          selected={choice === "signUp"}
          onSelect={() => setChoice("signUp")}
        />
        {guests && (
          <OptionCard
            icon={guestCodes === "EMAIL" ? IconMail : IconBrandWhatsapp}
            title={t("guest")}
            description={t(guestCodes === "EMAIL" ? "guestHintEmail" : "guestHint")}
            selected={choice === "guest"}
            onSelect={() => setChoice("guest")}
          />
        )}
        {tried && !choice && (
          <p role="alert" className="text-sm text-danger">
            {t("required")}
          </p>
        )}
      </div>
      <StepActions onBack={back} />
    </StepForm>
  );
}

export function GuestNameStep({ draft, update, next, back }: StepProps) {
  const t = useTranslations("site.book.guest");
  const fields = useTranslations("common.fields");
  const [tried, setTried] = useState(false);
  const firstOk = Name("First name").safeParse(draft.guestFirstName).success;
  const lastOk = Name("Last name").safeParse(draft.guestLastName).success;
  return (
    <StepForm onSubmit={() => (firstOk && lastOk ? next() : setTried(true))}>
      <StepHeading eyebrow={t("eyebrow")} title={t("nameTitle")} body={t("nameBody")} />
      <div className="grid max-w-140 gap-3 sm:grid-cols-2">
        <Field
          label={fields("firstName")}
          error={tried && !firstOk ? t("nameRequired") : undefined}
        >
          <Input
            autoComplete="given-name"
            value={draft.guestFirstName}
            onChange={(event) => update({ guestFirstName: event.target.value })}
            startAdornment={<IconUser aria-hidden className="size-4.5" stroke={1.75} />}
            className="h-12"
            autoFocus
          />
        </Field>
        <Field label={fields("lastName")} error={tried && !lastOk ? t("nameRequired") : undefined}>
          <Input
            autoComplete="family-name"
            value={draft.guestLastName}
            onChange={(event) => update({ guestLastName: event.target.value })}
            className="h-12"
          />
        </Field>
      </div>
      <StepActions onBack={back} />
    </StepForm>
  );
}

// Starts the guest session, which sends a code to the email, or to the phone on WhatsApp. The phone is asked for either
// way: the driver calls it.
export function GuestContactStep({ draft, update, next, back }: StepProps) {
  const t = useTranslations("site.book.guest");
  const byEmail = useGuestCodes() === "EMAIL";
  const locale = useLocale();
  const client = useQueryClient();
  const errorMessage = useErrorMessage();
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const emailOk = Email.safeParse(draft.guestEmail).success;
  const input = {
    firstName: draft.guestFirstName,
    lastName: draft.guestLastName,
    phone: draft.guestPhone,
    email: draft.guestEmail,
    locale,
  };
  const phoneOk = GuestStart.shape.phone.safeParse(draft.guestPhone).success;

  const send = async () => {
    if (!phoneOk || !emailOk) return setTried(true);
    setBusy(true);
    setError(null);
    try {
      const guest = await call(siteApi.guest.$post({ json: GuestStart.parse(input) }));
      client.setQueryData(
        sessionKey("guest"),
        guest.verified ? { status: "signed-in", user: guest } : { status: "unverified" },
      );
      const to = guest.verifyBy === "EMAIL" ? guest.email : guest.phone;
      update({ guestCodeSentTo: { via: guest.verifyBy, to } });
      next();
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  };

  return (
    <StepForm onSubmit={() => void send()}>
      <StepHeading
        eyebrow={t("eyebrow")}
        title={t("contactTitle")}
        body={t(byEmail ? "contactBodyEmail" : "contactBody")}
      />
      <div className="flex max-w-140 flex-col gap-4">
        {error && <Alert tone="danger" title={error} />}
        <Field
          label={t(byEmail ? "phone" : "whatsapp")}
          error={tried && !phoneOk ? t("phoneRequired") : undefined}
        >
          <PhoneInput
            value={draft.guestPhone}
            onChange={(guestPhone) => update({ guestPhone })}
            autoComplete="tel"
            countries="all"
          />
        </Field>
        <Field label={t("email")} error={tried && !emailOk ? t("emailRequired") : undefined}>
          <Input
            type="email"
            dir="ltr"
            autoComplete="email"
            value={draft.guestEmail}
            onChange={(event) => update({ guestEmail: event.target.value })}
            startAdornment={<IconMail aria-hidden className="size-4.5" stroke={1.75} />}
            className="h-12"
          />
        </Field>
      </div>
      <StepActions onBack={back} busy={busy} continueLabel={t("sendCode")} />
    </StepForm>
  );
}

export function GuestCodeStep({ draft, next, back }: StepProps) {
  const t = useTranslations("site.book.guest");
  const client = useQueryClient();
  const errorMessage = useErrorMessage();
  const [code, setCode] = useState("");
  // Where this code really went, not where the setting sends new ones.
  const sentTo = draft.guestCodeSentTo?.to;
  const byEmail = draft.guestCodeSentTo?.via === "EMAIL";
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const verify = async (value = code) => {
    if (!/^\d{6}$/.test(value)) return setError(t("codeRequired"));
    setBusy(true);
    setError(null);
    try {
      const guest = await call(siteApi.guest.verify.$post({ json: { code: value } }));
      client.setQueryData(sessionKey("guest"), { status: "signed-in", user: guest });
      next();
    } catch (failure) {
      setError(errorMessage(failure));
      setCode("");
    } finally {
      setBusy(false);
    }
  };

  const resend = async () => {
    try {
      await call(siteApi.guest.verify.resend.$post());
      toast.success(t("resent"));
    } catch (failure) {
      toast.error(errorMessage(failure));
    }
  };

  return (
    <StepForm onSubmit={() => void verify()}>
      <StepHeading
        eyebrow={t("eyebrow")}
        title={t("codeTitle")}
        body={t.rich(byEmail ? "codeBodyEmail" : "codeBody", {
          to: () => <span dir="ltr">{sentTo}</span>,
        })}
      />
      <div className="flex max-w-140 flex-col gap-3">
        <Field label={t("code")} error={error ?? undefined}>
          <CodeInput
            value={code}
            onChange={setCode}
            onComplete={(value) => void verify(value)}
            autoFocus
          />
        </Field>
        <div className="flex flex-wrap gap-4 text-sm">
          <button
            type="button"
            onClick={() => void resend()}
            className="font-medium text-primary hover:underline"
          >
            {t("resend")}
          </button>
          {back && (
            <button
              type="button"
              onClick={back}
              className="font-medium text-primary hover:underline"
            >
              {t(byEmail ? "changeEmail" : "changeNumber")}
            </button>
          )}
        </div>
      </div>
      <StepActions onBack={back} busy={busy} continueLabel={t("verify")} />
    </StepForm>
  );
}
