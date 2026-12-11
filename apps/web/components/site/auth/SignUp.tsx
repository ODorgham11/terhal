"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { IconMail, IconUser } from "@tabler/icons-react";
import { motion } from "motion/react";
import { Email, Name, Password, Phone, type ContactChannel } from "@terhal/contracts";
import interior from "@/assets/site/interior.jpg";
import { useWhatsApp } from "@/components/providers/Prelaunch";
import { Field } from "@/components/ui/Field";
import { Input } from "@/components/ui/Input";
import { PasswordInput } from "@/components/ui/PasswordInput";
import { PhoneInput } from "@/components/ui/PhoneInput";
import { call, isApiError, siteApi, useErrorMessage } from "@/lib/api";
import { siteRoutes } from "@/lib/session/routes";
import { useCustomerSession } from "@/lib/session/sessions";
import { cn } from "@/lib/cn";
import { AuthActions, AuthError, AuthFrame, AuthHeading, Rise } from "./AuthFrame";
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
  const whatsapp = useWhatsApp();
  const [chosen, setVerifyBy] = useState<ContactChannel>("WHATSAPP");
  // Before launch there are no WhatsApp codes: the email confirms the account.
  const verifyBy: ContactChannel = whatsapp ? chosen : "EMAIL";
  const plain = !whatsapp && (step === "contact" || step === "password");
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
          <AuthHeading
            eyebrow={t("eyebrow")}
            title={t(`${step}Title`)}
            body={
              plain
                ? t(step === "contact" ? "contactBodyPlain" : "passwordBodyPlain")
                : t(`${step}Body`)
            }
          />
          <AuthError message={error} />
          {step === "name" && (
            <Rise order={0} className="grid gap-3 sm:grid-cols-2">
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
            </Rise>
          )}
          {step === "contact" && (
            <>
              <Rise order={0}>
                <Field
                  label={t(whatsapp ? "whatsapp" : "whatsappPlain")}
                  error={show(problems.phone) ? t("phoneInvalid") : undefined}
                >
                  <PhoneInput
                    value={phone}
                    onChange={setPhone}
                    autoComplete="tel"
                    countries="all"
                  />
                </Field>
              </Rise>
              <Rise order={1}>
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
              </Rise>
              {whatsapp && (
                <Rise order={2}>
                  <fieldset className="flex flex-col gap-2">
                    <legend className="mb-2 text-sm font-medium text-foreground">
                      {t("verifyBy")}
                    </legend>
                    <div className="flex w-fit gap-1 rounded-full border border-input bg-surface p-1">
                      {(["WHATSAPP", "EMAIL"] as const).map((channel) => (
                        <button
                          key={channel}
                          type="button"
                          aria-pressed={verifyBy === channel}
                          onClick={() => setVerifyBy(channel)}
                          className={cn(
                            "relative h-8 rounded-full px-4 text-sm font-medium transition-colors duration-200 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                            verifyBy === channel
                              ? "text-primary-foreground"
                              : "text-foreground hover:text-primary",
                          )}
                        >
                          {/* The maroon pill slides to the chosen channel. */}
                          {verifyBy === channel && (
                            <motion.span
                              layoutId="verify-by"
                              className="absolute inset-0 rounded-full bg-primary"
                              transition={{ type: "spring", stiffness: 500, damping: 38 }}
                            />
                          )}
                          <span className="relative">
                            {t(channel === "EMAIL" ? "byEmail" : "byWhatsapp")}
                          </span>
                        </button>
                      ))}
                    </div>
                  </fieldset>
                </Rise>
              )}
            </>
          )}
          {step === "password" && (
            <Rise order={0}>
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
            </Rise>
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
