"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useQueryClient } from "@tanstack/react-query";
import { IconMail } from "@tabler/icons-react";
import { CustomerIdentifier, type Customer } from "@terhal/contracts";
import { useWhatsApp } from "@/components/providers/Prelaunch";
import { Shake } from "@/components/site/motion";
import { Field } from "@/components/ui/Field";
import { Input } from "@/components/ui/Input";
import { PasswordInput } from "@/components/ui/PasswordInput";
import { call, isApiError, siteApi, useErrorMessage } from "@/lib/api";
import { safeNext, siteRoutes, withNext } from "@/lib/session/routes";
import { sessionKey, useCustomerSession } from "@/lib/session/sessions";
import { AuthActions, AuthError, AuthFrame, AuthHeading, Rise } from "./AuthFrame";
import { CodeStep } from "./CodeStep";

// Where to go once signed in: the page that sent them here, or their trips.
export const nextPath = () =>
  safeNext(new URLSearchParams(window.location.search).get("next"), siteRoutes.trips);

// A link to another auth page that passes the ?next= on, so signing up instead still comes back to the same place.
// Read in the browser; on the server it's the plain route.
export function useAuthHref(route: string) {
  return useSyncExternalStore(
    () => () => {},
    () => withNext(route, new URLSearchParams(window.location.search).get("next") ?? "/"),
    () => route,
  );
}

export function useSignedIn() {
  const client = useQueryClient();
  const router = useRouter();
  return (customer: Customer) => {
    client.setQueryData(sessionKey("customer"), { status: "signed-in", user: customer });
    router.replace(nextPath());
  };
}

type Step = "identifier" | "password" | "code";

// Sign in one question at a time: the email or WhatsApp number, then the password. An account that was never
// confirmed gets a new code from the API, and a third step to enter it.
export function SignIn() {
  const t = useTranslations("site.auth.signIn");
  const auth = useTranslations("site.auth");
  const router = useRouter();
  const session = useCustomerSession();
  const signedIn = useSignedIn();
  const errorMessage = useErrorMessage();
  const [step, setStep] = useState<Step>("identifier");
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [failures, setFailures] = useState(0);
  const whatsapp = useWhatsApp();
  const signUpHref = useAuthHref(siteRoutes.signUp);

  // Already signed in (another tab, the back button): straight on.
  useEffect(() => {
    if (session.status === "signed-in") router.replace(nextPath());
  }, [session.status, router]);

  const checkIdentifier = () => {
    const parsed = CustomerIdentifier.safeParse(identifier);
    if (!parsed.success) return setError(t("identifierInvalid"));
    setError(null);
    setStep("password");
  };

  const signIn = async () => {
    if (!password) return setError(t("passwordRequired"));
    setBusy(true);
    setError(null);
    try {
      signedIn(await call(siteApi.auth["sign-in"].$post({ json: { identifier, password } })));
    } catch (failure) {
      if (isApiError(failure) && failure.code === "VERIFICATION_REQUIRED") setStep("code");
      else {
        setError(errorMessage(failure));
        setFailures((count) => count + 1);
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthFrame
      corner={step === "code" ? t("confirm") : t("corner")}
      step={step}
      position={["identifier", "password", "code"].indexOf(step)}
      footer={
        step === "password" ? (
          <>
            {t("trouble")}{" "}
            <Link
              href={siteRoutes.forgotPassword}
              className="font-medium text-primary hover:underline"
            >
              {t("reset")}
            </Link>
          </>
        ) : (
          <>
            {t("new")}{" "}
            <Link href={signUpHref} className="font-medium text-primary hover:underline">
              {t("create")}
            </Link>
          </>
        )
      }
    >
      {step === "code" ? (
        <CodeStep
          identifier={identifier}
          onBack={() => setStep("password")}
          onVerified={signedIn}
          title={t("codeTitle")}
          body={t("codeBody")}
        />
      ) : (
        <form
          noValidate
          className="flex flex-col gap-5"
          onSubmit={(event) => {
            event.preventDefault();
            if (step === "identifier") checkIdentifier();
            else void signIn();
          }}
        >
          {step === "identifier" ? (
            <AuthHeading
              eyebrow={t("eyebrow")}
              title={t("title")}
              body={t(whatsapp ? "body" : "bodyPlain")}
            />
          ) : (
            <AuthHeading eyebrow={<span dir="ltr">{identifier}</span>} title={t("passwordTitle")} />
          )}
          <AuthError message={error} />
          {step === "identifier" ? (
            <Rise order={0}>
              <Field label={t(whatsapp ? "identifier" : "identifierPlain")}>
                <Input
                  dir="ltr"
                  autoComplete="username"
                  autoFocus
                  value={identifier}
                  onChange={(event) => setIdentifier(event.target.value)}
                  startAdornment={<IconMail aria-hidden className="size-4.5" stroke={1.75} />}
                />
              </Field>
            </Rise>
          ) : (
            <Rise order={0}>
              <Shake trigger={failures}>
                <Field label={t("password")}>
                  <PasswordInput
                    autoComplete="current-password"
                    autoFocus
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                  />
                </Field>
              </Shake>
            </Rise>
          )}
          <AuthActions
            onBack={step === "password" ? () => setStep("identifier") : undefined}
            label={step === "identifier" ? auth("continue") : t("submit")}
            busy={busy}
          />
        </form>
      )}
    </AuthFrame>
  );
}
