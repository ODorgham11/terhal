"use client";

import { useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { IconMail } from "@tabler/icons-react";
import { Email, Password } from "@terhal/contracts";
import { Field } from "@/components/ui/Field";
import { Input } from "@/components/ui/Input";
import { PasswordInput } from "@/components/ui/PasswordInput";
import { call, siteApi, useErrorMessage } from "@/lib/api";
import { useLinkToken } from "@/lib/session/link-token";
import { siteRoutes } from "@/lib/session/routes";
import { AuthActions, AuthError, AuthFrame, AuthHeading, Rise } from "./AuthFrame";

const BackToSignIn = () => {
  const t = useTranslations("site.auth.reset");
  return (
    <Link href={siteRoutes.signIn} className="font-medium text-primary hover:underline">
      {t("backToSignIn")}
    </Link>
  );
};

// Ask for a reset link by email. The API answers the same whether or not the email has an account, so the page does
// too: it always says a link is on its way if the address is known.
export function ForgotPassword() {
  const t = useTranslations("site.auth.reset");
  const errorMessage = useErrorMessage();
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const send = async () => {
    if (!Email.safeParse(email).success) return setError(t("emailInvalid"));
    setBusy(true);
    setError(null);
    try {
      await call(siteApi.auth.password.reset.request.$post({ json: { email } }));
      setSent(true);
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthFrame corner={<BackToSignIn />} step={sent ? "sent" : "form"} position={sent ? 1 : 0}>
      {sent ? (
        <AuthHeading
          eyebrow={t("eyebrow")}
          title={t("sentTitle")}
          body={t.rich("sentBody", { to: () => <span dir="ltr">{email}</span> })}
        />
      ) : (
        <form
          noValidate
          className="flex flex-col gap-5"
          onSubmit={(event) => {
            event.preventDefault();
            void send();
          }}
        >
          <AuthHeading eyebrow={t("eyebrow")} title={t("forgotTitle")} body={t("forgotBody")} />
          <Rise order={0}>
            <Field label={t("email")} error={error ?? undefined}>
              <Input
                type="email"
                dir="ltr"
                autoComplete="email"
                autoFocus
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                startAdornment={<IconMail aria-hidden className="size-4.5" stroke={1.75} />}
              />
            </Field>
          </Rise>
          <AuthActions label={t("send")} busy={busy} />
        </form>
      )}
    </AuthFrame>
  );
}

// Set a new password from the emailed link, then sign in with it.
export function ResetPassword() {
  const t = useTranslations("site.auth.reset");
  const errorMessage = useErrorMessage();
  const token = useLinkToken();
  const [password, setPassword] = useState("");
  const [done, setDone] = useState(false);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const weak = !Password.safeParse(password).success;

  const save = async () => {
    setTried(true);
    if (weak || !token) return;
    setBusy(true);
    setError(null);
    try {
      await call(siteApi.auth.password.reset.complete.$post({ json: { token, password } }));
      setDone(true);
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  };

  if (token === undefined) return <AuthFrame>{null}</AuthFrame>;

  return (
    <AuthFrame corner={<BackToSignIn />} step={done ? "done" : "form"} position={done ? 1 : 0}>
      {token === null ? (
        <AuthHeading eyebrow={t("eyebrow")} title={t("expiredTitle")} body={t("expiredBody")} />
      ) : done ? (
        <>
          <AuthHeading eyebrow={t("eyebrow")} title={t("doneTitle")} body={t("doneBody")} />
          <Link
            href={siteRoutes.signIn}
            className="inline-flex h-11 w-fit items-center rounded-lg bg-primary px-5 text-sm font-medium text-primary-foreground hover:bg-primary-hover"
          >
            {t("signIn")}
          </Link>
        </>
      ) : (
        <form
          noValidate
          className="flex flex-col gap-5"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <AuthHeading eyebrow={t("eyebrow")} title={t("resetTitle")} body={t("resetBody")} />
          <AuthError message={error} />
          <Rise order={0}>
            <Field
              label={t("newPassword")}
              hint={t("passwordHint")}
              error={tried && weak ? t("passwordInvalid") : undefined}
            >
              <PasswordInput
                autoComplete="new-password"
                autoFocus
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
            </Field>
          </Rise>
          <AuthActions label={t("save")} busy={busy} />
        </form>
      )}
    </AuthFrame>
  );
}
