"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { IconMail, IconUser } from "@tabler/icons-react";
import { Email, Name, Password, Phone, type ContactChannel } from "@terhal/contracts";
import interior from "@/assets/site/interior.jpg";
import { Alert } from "@/components/ui/Alert";
import { Field } from "@/components/ui/Field";
import { Input } from "@/components/ui/Input";
import { PasswordInput } from "@/components/ui/PasswordInput";
import { PhoneInput } from "@/components/ui/PhoneInput";
import { call, isApiError, siteApi, useErrorMessage } from "@/lib/api";
import { siteRoutes } from "@/lib/session/routes";
import { useCustomerSession } from "@/lib/session/sessions";
import { cn } from "@/lib/cn";
import { AuthActions, AuthFrame, AuthHeading } from "./AuthFrame";
import { CodeStep } from "./CodeStep";
import { nextPath, useAuthHref, useSignedIn } from "./SignIn";

const steps = ["name", "contact", "password", "code"] as const;
type Step = (typeof steps)[number];

// Make an account in four short steps: the name, how to reach them, a password, then the code that confirms the
// contact they chose (WhatsApp by default, or email). Confirming signs them in and goes back where they came from.
export function SignUp() {
  const t = useTranslations("site.auth.signUp");
  const auth = useTranslations("site.auth");
  const fields = useTranslations("common.fields");
  const locale = useLocale();
  const router = useRouter();
  const session = useCustomerSession();
  const signedIn = useSignedIn();
  const errorMessage = useErrorMessage();
  const [step, setStep] = useState<Step>("name");
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [verifyBy, setVerifyBy] = useState<ContactChannel>("WHATSAPP");
  const [password, setPassword] = useState("");
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const signInHref = useAuthHref(siteRoutes.signIn);

  useEffect(() => {
    if (session.status === "signed-in") router.replace(nextPath());
  }, [session.status, router]);

  const go = (next: Step) => {
    setTried(false);
    setError(null);
    setStep(next);
  };

  const problems = {
    firstName: !Name("First name").safeParse(firstName).success,
    lastName: !Name("Last name").safeParse(lastName).success,
    phone: !Phone.safeParse(phone).success,
    email: !Email.safeParse(email).success,
    password: Password.safeParse(password).error?.issues[0]?.message ?? null,
  };

  const submit = async () => {
    setTried(true);
    if (step === "name") return !problems.firstName && !problems.lastName && go("contact");
    if (step === "contact") return !problems.phone && !problems.email && go("password");
    if (problems.password) return;
    setBusy(true);
    setError(null);
    try {
      await call(
        siteApi.auth["sign-up"].$post({
          json: { firstName, lastName, phone, email, password, locale, verifyBy },
        }),
      );
      go("code");
    } catch (failure) {
      setError(errorMessage(failure));
      // A taken email or phone is fixed on the contact step.
      if (isApiError(failure) && failure.status === 409) setStep("contact");
    } finally {
      setBusy(false);
    }
  };

  const number = steps.indexOf(step) + 1;
  const show = (problem: boolean) => tried && problem;

  return (
    <AuthFrame
      photo={interior}
      corner={t("stepOf", { number, count: steps.length })}
      step={step}
      position={number}
      footer={
        <>
          {t("haveAccount")}{" "}
          <Link href={signInHref} className="font-medium text-primary hover:underline">
            {t("signIn")}
          </Link>
        </>
      }
    >
      {step === "code" ? (
        <CodeStep
          identifier={verifyBy === "EMAIL" ? email : phone}
          eyebrow={t("eyebrow")}
          title={t("codeTitle")}
          body={t.rich(verifyBy === "EMAIL" ? "codeEmail" : "codeWhatsapp", {
            to: () => <span dir="ltr">{verifyBy === "EMAIL" ? email : phone}</span>,
          })}
          onBack={() => go("contact")}
          onVerified={signedIn}
        />
      ) : (
        <form
          noValidate
          className="flex flex-col gap-5"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <AuthHeading eyebrow={t("eyebrow")} title={t(`${step}Title`)} body={t(`${step}Body`)} />
          {error && <Alert tone="danger" title={error} />}
          {step === "name" && (
            <div className="grid gap-3 sm:grid-cols-2">
              <Field
                label={fields("firstName")}
                error={show(problems.firstName) ? t("nameInvalid") : undefined}
              >
                <Input
                  autoComplete="given-name"
                  autoFocus
                  value={firstName}
                  onChange={(event) => setFirstName(event.target.value)}
                  startAdornment={<IconUser aria-hidden className="size-4.5" stroke={1.75} />}
                />
              </Field>
              <Field
                label={fields("lastName")}
                error={show(problems.lastName) ? t("nameInvalid") : undefined}
              >
                <Input
                  autoComplete="family-name"
                  value={lastName}
                  onChange={(event) => setLastName(event.target.value)}
                />
              </Field>
            </div>
          )}
          {step === "contact" && (
            <>
              <Field
                label={t("whatsapp")}
                error={show(problems.phone) ? t("phoneInvalid") : undefined}
              >
                <PhoneInput value={phone} onChange={setPhone} autoComplete="tel" countries="all" />
              </Field>
              <Field
                label={fields("email")}
                error={show(problems.email) ? t("emailInvalid") : undefined}
              >
                <Input
                  type="email"
                  dir="ltr"
                  autoComplete="email"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  startAdornment={<IconMail aria-hidden className="size-4.5" stroke={1.75} />}
                />
              </Field>
              <fieldset className="flex flex-col gap-2">
                <legend className="mb-2 text-sm font-medium text-foreground">
                  {t("verifyBy")}
                </legend>
                <div className="flex gap-2">
                  {(["WHATSAPP", "EMAIL"] as const).map((channel) => (
                    <button
                      key={channel}
                      type="button"
                      aria-pressed={verifyBy === channel}
                      onClick={() => setVerifyBy(channel)}
                      className={cn(
                        "h-9 rounded-full border px-4 text-sm font-medium transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                        verifyBy === channel
                          ? "border-primary bg-primary text-primary-foreground"
                          : "border-input bg-surface text-foreground hover:bg-hover",
                      )}
                    >
                      {t(channel === "EMAIL" ? "byEmail" : "byWhatsapp")}
                    </button>
                  ))}
                </div>
              </fieldset>
            </>
          )}
          {step === "password" && (
            <Field
              label={fields("password")}
              hint={t("passwordHint")}
              error={tried && problems.password ? t("passwordInvalid") : undefined}
            >
              <PasswordInput
                autoComplete="new-password"
                autoFocus
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
            </Field>
          )}
          <AuthActions
            onBack={
              step === "name" ? undefined : () => go(step === "password" ? "contact" : "name")
            }
            label={step === "password" ? t("create") : auth("continue")}
            busy={busy}
          />
        </form>
      )}
    </AuthFrame>
  );
}
