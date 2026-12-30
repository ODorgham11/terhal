"use client";

import { useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useQueryClient } from "@tanstack/react-query";
import {
  IconBrandWhatsapp,
  IconPhone,
  IconCheck,
  IconLanguage,
  IconLock,
  IconLogout,
  IconMail,
  IconUser,
} from "@tabler/icons-react";
import { Email, Name, Password, Phone, type Customer } from "@terhal/contracts";
import { useWhatsApp } from "@/components/providers/Prelaunch";
import { RequireCustomer } from "@/components/session/RequireSession";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { CodeInput } from "@/components/ui/CodeInput";
import { Dialog, DialogClose, DialogContent, DialogFooter } from "@/components/ui/Dialog";
import { Field } from "@/components/ui/Field";
import { Input } from "@/components/ui/Input";
import { PasswordInput } from "@/components/ui/PasswordInput";
import { PhoneInput } from "@/components/ui/PhoneInput";
import { Skeleton } from "@/components/ui/Skeleton";
import { toast } from "@/components/ui/Toast";
import { localeNames } from "@/components/LocaleSwitcher";
import { locales, type Locale } from "@/i18n/locales";
import { setLocaleCookie } from "@/i18n/set-locale";
import { call, siteApi, useErrorMessage } from "@/lib/api";
import { displayPhone } from "@/lib/contact";
import { sessionKey } from "@/lib/session/sessions";
import { useSignOut } from "@/lib/session/useSignOut";

// The signed-in customer's details changed: the session holds them, so the header's name follows at once.
function useSaved() {
  const client = useQueryClient();
  return (customer: Customer) =>
    client.setQueryData(sessionKey("customer"), { status: "signed-in", user: customer });
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col rounded-2xl border border-border bg-surface px-6 py-6 md:px-7">
      <h2 className="mb-3 text-base font-semibold">{title}</h2>
      <ul className="flex flex-col">{children}</ul>
    </section>
  );
}

function Row({
  icon: Icon,
  label,
  children,
  action,
}: {
  icon: typeof IconUser;
  label: string;
  children: ReactNode;
  action: ReactNode;
}) {
  return (
    <li className="flex items-center gap-4 border-b border-border py-4 last:border-0 last:pb-0">
      <Icon aria-hidden className="size-5 shrink-0 text-accent" stroke={1.75} />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="text-xs text-muted">{label}</span>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-base">{children}</div>
      </div>
      {action}
    </li>
  );
}

function Verified({ verified }: { verified: boolean }) {
  const t = useTranslations("site.account");
  return verified ? (
    <Badge tone="success">
      <IconCheck aria-hidden className="size-3" stroke={2.5} />
      {t("verified")}
    </Badge>
  ) : (
    <Badge tone="warning">{t("notVerified")}</Badge>
  );
}

// A dialog whose form submits with Enter; the footer holds Cancel and the submit button.
function FormDialog({
  open,
  onOpenChange,
  eyebrow,
  title,
  description,
  submit,
  busy,
  onSubmit,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  eyebrow?: string;
  title: string;
  description?: ReactNode;
  submit: string;
  busy: boolean;
  onSubmit: () => void;
  children: ReactNode;
}) {
  const t = useTranslations("site.account");
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title={
          <span className="flex flex-col gap-2">
            {eyebrow && <span className="text-sm font-medium text-accent">{eyebrow}</span>}
            <span className="font-display text-[28px] leading-9 font-normal">{title}</span>
          </span>
        }
        description={description}
      >
        <form
          noValidate
          className="flex flex-col gap-5"
          onSubmit={(event) => {
            event.preventDefault();
            onSubmit();
          }}
        >
          {children}
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="secondary">{t("cancel")}</Button>
            </DialogClose>
            <Button type="submit" loading={busy}>
              {submit}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// --- Name ---

function EditName({ customer }: { customer: Customer }) {
  const t = useTranslations("site.account");
  const fields = useTranslations("common.fields");
  const errorMessage = useErrorMessage();
  const saved = useSaved();
  const [open, setOpen] = useState(false);
  const [firstName, setFirstName] = useState(customer.firstName);
  const [lastName, setLastName] = useState(customer.lastName);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const bad = {
    first: !Name("First name").safeParse(firstName).success,
    last: !Name("Last name").safeParse(lastName).success,
  };

  const save = async () => {
    setTried(true);
    if (bad.first || bad.last) return;
    setBusy(true);
    try {
      saved(await call(siteApi.account.$patch({ json: { firstName, lastName } })));
      toast.success(t("nameSaved"));
      setOpen(false);
    } catch (failure) {
      toast.error(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Button
        variant="secondary"
        onClick={() => {
          setFirstName(customer.firstName);
          setLastName(customer.lastName);
          setTried(false);
          setOpen(true);
        }}
      >
        {t("edit")}
      </Button>
      <FormDialog
        open={open}
        onOpenChange={setOpen}
        title={t("nameTitle")}
        description={t("nameBody")}
        submit={t("save")}
        busy={busy}
        onSubmit={() => void save()}
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <Field
            label={fields("firstName")}
            error={tried && bad.first ? t("nameInvalid") : undefined}
          >
            <Input
              value={firstName}
              onChange={(event) => setFirstName(event.target.value)}
              autoFocus
            />
          </Field>
          <Field
            label={fields("lastName")}
            error={tried && bad.last ? t("nameInvalid") : undefined}
          >
            <Input value={lastName} onChange={(event) => setLastName(event.target.value)} />
          </Field>
        </div>
      </FormDialog>
    </>
  );
}

// --- The second number: only for calling, so it's saved without a code ---

function EditSecondPhone({ customer }: { customer: Customer }) {
  const t = useTranslations("site.account");
  const fields = useTranslations("common.fields");
  const errorMessage = useErrorMessage();
  const saved = useSaved();
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState("");
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const invalid = value !== "" && !Phone.safeParse(value).success;

  const save = async () => {
    setTried(true);
    if (invalid) return;
    setBusy(true);
    try {
      saved(await call(siteApi.account.$patch({ json: { secondPhone: value || null } })));
      toast.success(t(value ? "secondSaved" : "secondRemoved"));
      setOpen(false);
    } catch (failure) {
      toast.error(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Button
        variant="secondary"
        onClick={() => {
          setValue(customer.secondPhone ?? "");
          setTried(false);
          setOpen(true);
        }}
      >
        {t(customer.secondPhone ? "change" : "add")}
      </Button>
      <FormDialog
        open={open}
        onOpenChange={setOpen}
        title={t("secondTitle")}
        description={t("secondBody")}
        submit={t("save")}
        busy={busy}
        onSubmit={() => void save()}
      >
        <Field
          label={fields("secondPhone")}
          error={tried && invalid ? t("phoneInvalid") : undefined}
        >
          <PhoneInput value={value} onChange={setValue} countries="all" autoComplete="off" />
        </Field>
      </FormDialog>
    </>
  );
}

// --- WhatsApp number or email: the new one and the password, then the code sent to it ---

function ChangeContact({ kind, customer }: { kind: "phone" | "email"; customer: Customer }) {
  const t = useTranslations("site.account");
  const errorMessage = useErrorMessage();
  const saved = useSaved();
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<"value" | "code">("value");
  const [value, setValue] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const current = kind === "phone" ? customer.phone : customer.email;
  const verified = kind === "phone" ? customer.phoneVerified : customer.emailVerified;
  const invalid = !(kind === "phone" ? Phone : Email).safeParse(value).success;
  const endpoint = siteApi.account[kind];

  const start = (verifyCurrent: boolean) => {
    setValue(verifyCurrent ? current : "");
    setPassword("");
    setCode("");
    setTried(false);
    setStep("value");
    setOpen(true);
  };

  const send = async () => {
    setTried(true);
    if (invalid || !password) return;
    setBusy(true);
    try {
      if (kind === "phone")
        await call(siteApi.account.phone.$post({ json: { phone: value, password } }));
      else await call(siteApi.account.email.$post({ json: { email: value, password } }));
      setTried(false);
      setStep("code");
    } catch (failure) {
      toast.error(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  };

  const confirm = async (entered = code) => {
    if (!/^\d{6}$/.test(entered)) return setTried(true);
    setBusy(true);
    try {
      saved(await call(endpoint.confirm.$post({ json: { code: entered } })));
      toast.success(t(kind === "phone" ? "phoneSaved" : "emailSaved"));
      setOpen(false);
    } catch (failure) {
      toast.error(errorMessage(failure));
      setCode("");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="flex flex-col items-end gap-1.5">
        <Button variant="secondary" onClick={() => start(false)}>
          {t("change")}
        </Button>
        {!verified && (
          <button
            type="button"
            onClick={() => start(true)}
            className="text-xs font-medium text-primary hover:underline"
          >
            {t("verifyNow")}
          </button>
        )}
      </div>
      <FormDialog
        open={open}
        onOpenChange={setOpen}
        eyebrow={t("stepOf", { number: step === "value" ? 1 : 2, count: 2 })}
        title={step === "code" ? t("codeTitle") : t(kind === "phone" ? "phoneTitle" : "emailTitle")}
        description={
          step === "code"
            ? t.rich(kind === "phone" ? "codeBodyPhone" : "codeBodyEmail", {
                to: () => <span dir="ltr">{value}</span>,
              })
            : t(kind === "phone" ? "phoneBody" : "emailBody")
        }
        submit={step === "code" ? t("confirm") : t("sendCode")}
        busy={busy}
        onSubmit={() => void (step === "code" ? confirm() : send())}
      >
        {step === "value" ? (
          <>
            <Field
              label={t(kind === "phone" ? "newWhatsapp" : "newEmail")}
              error={
                tried && invalid ? t(kind === "phone" ? "phoneInvalid" : "emailInvalid") : undefined
              }
            >
              {kind === "phone" ? (
                <PhoneInput value={value} onChange={setValue} countries="all" autoComplete="tel" />
              ) : (
                <Input
                  type="email"
                  dir="ltr"
                  autoComplete="email"
                  value={value}
                  onChange={(event) => setValue(event.target.value)}
                  startAdornment={<IconMail aria-hidden className="size-4.5" stroke={1.75} />}
                />
              )}
            </Field>
            <Field
              label={t("currentPassword")}
              hint={t("passwordWhy")}
              error={tried && !password ? t("passwordRequired") : undefined}
            >
              <PasswordInput
                autoComplete="current-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
            </Field>
          </>
        ) : (
          <Field label={t("code")} error={tried ? t("codeRequired") : undefined}>
            <CodeInput
              value={code}
              onChange={setCode}
              onComplete={(entered) => void confirm(entered)}
              autoFocus
            />
          </Field>
        )}
      </FormDialog>
    </>
  );
}

// --- Password ---

function ChangePasswordButton() {
  const t = useTranslations("site.account");
  const errorMessage = useErrorMessage();
  const [open, setOpen] = useState(false);
  const [currentPassword, setCurrent] = useState("");
  const [newPassword, setNew] = useState("");
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const weak = !Password.safeParse(newPassword).success;

  const save = async () => {
    setTried(true);
    if (!currentPassword || weak) return;
    setBusy(true);
    try {
      await call(siteApi.account.password.$post({ json: { currentPassword, newPassword } }));
      toast.success(t("passwordSaved"));
      setOpen(false);
    } catch (failure) {
      toast.error(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Button
        variant="secondary"
        onClick={() => {
          setCurrent("");
          setNew("");
          setTried(false);
          setOpen(true);
        }}
      >
        {t("change")}
      </Button>
      <FormDialog
        open={open}
        onOpenChange={setOpen}
        title={t("passwordTitle")}
        description={t("passwordBody")}
        submit={t("save")}
        busy={busy}
        onSubmit={() => void save()}
      >
        <Field
          label={t("currentPassword")}
          error={tried && !currentPassword ? t("passwordRequired") : undefined}
        >
          <PasswordInput
            autoComplete="current-password"
            value={currentPassword}
            onChange={(event) => setCurrent(event.target.value)}
            autoFocus
          />
        </Field>
        <Field
          label={t("newPassword")}
          hint={t("passwordHint")}
          error={tried && weak ? t("passwordInvalid") : undefined}
        >
          <PasswordInput
            autoComplete="new-password"
            value={newPassword}
            onChange={(event) => setNew(event.target.value)}
          />
        </Field>
      </FormDialog>
    </>
  );
}

// --- Language: saved on the account (for its messages) and in the cookie (for the site) ---

function LanguageButton() {
  const language = useTranslations("common.locale");
  const errorMessage = useErrorMessage();
  const saved = useSaved();
  const router = useRouter();
  const current = useLocale() as Locale;
  const next = locales.find((locale) => locale !== current) ?? current;
  const [busy, setBusy] = useState(false);

  const change = async () => {
    setBusy(true);
    try {
      saved(await call(siteApi.account.$patch({ json: { locale: next } })));
      setLocaleCookie(next);
      router.refresh();
    } catch (failure) {
      toast.error(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Button
      variant="secondary"
      loading={busy}
      onClick={() => void change()}
      aria-label={language("switchTo", { language: localeNames[next] })}
    >
      <span lang={next}>{localeNames[next]}</span>
    </Button>
  );
}

function AccountDetails({ customer }: { customer: Customer }) {
  const t = useTranslations("site.account");
  const fields = useTranslations("common.fields");
  const whatsapp = useWhatsApp();
  const locale = useLocale() as Locale;
  const errorMessage = useErrorMessage();
  const signOut = useSignOut("customer");

  const signOutOthers = async () => {
    try {
      await call(siteApi.account.sessions.all.revoke.$post());
      toast.success(t("othersSignedOut"));
    } catch (failure) {
      toast.error(errorMessage(failure));
    }
  };

  return (
    <div className="flex flex-col gap-8">
      <Section title={t("profile")}>
        <Row icon={IconUser} label={t("name")} action={<EditName customer={customer} />}>
          {customer.firstName} {customer.lastName}
        </Row>
      </Section>
      <Section title={t("contact")}>
        {/* A new or unconfirmed number is confirmed with a code on WhatsApp, so before launch it's changed by phone. */}
        <Row
          icon={whatsapp ? IconBrandWhatsapp : IconPhone}
          label={t(whatsapp ? "whatsapp" : "whatsappPlain")}
          action={
            whatsapp ? (
              <ChangeContact kind="phone" customer={customer} />
            ) : (
              <span className="max-w-32 text-end text-xs text-muted">{t("phoneLater")}</span>
            )
          }
        >
          <span dir="ltr">{displayPhone(customer.phone)}</span>
          {whatsapp && <Verified verified={customer.phoneVerified} />}
        </Row>
        <Row
          icon={IconPhone}
          label={fields("secondPhone")}
          action={<EditSecondPhone customer={customer} />}
        >
          {customer.secondPhone ? (
            <span dir="ltr">{displayPhone(customer.secondPhone)}</span>
          ) : (
            <span className="text-muted">{t("secondNone")}</span>
          )}
        </Row>
        <Row
          icon={IconMail}
          label={t("email")}
          action={<ChangeContact kind="email" customer={customer} />}
        >
          <span dir="ltr" className="truncate">
            {customer.email}
          </span>
          <Verified verified={customer.emailVerified} />
        </Row>
      </Section>
      <Section title={t("security")}>
        <Row icon={IconLock} label={t("password")} action={<ChangePasswordButton />}>
          <span aria-label={t("passwordSet")}>••••••••</span>
        </Row>
        <Row icon={IconLanguage} label={t("language")} action={<LanguageButton />}>
          {localeNames[locale]}
        </Row>
      </Section>
      <div className="flex flex-wrap items-center justify-between gap-4 text-sm">
        <button
          type="button"
          onClick={() => void signOut()}
          className="flex items-center gap-2 font-medium text-foreground hover:underline"
        >
          <IconLogout aria-hidden className="size-4.5" stroke={1.75} />
          {t("signOut")}
        </button>
        <button
          type="button"
          onClick={() => void signOutOthers()}
          className="font-medium text-primary hover:underline"
        >
          {t("signOutOthers")}
        </button>
      </div>
    </div>
  );
}

// The customer's account: their name, how to reach them (each change confirmed with a code), password and language.
export function Account() {
  const t = useTranslations("site.account");
  return (
    <main className="mx-auto flex w-full max-w-280 flex-col gap-8 px-5 pt-10 pb-20 md:px-10 md:pt-16">
      <div className="flex flex-col gap-2">
        <h1 className="font-display text-[40px] leading-12 tracking-tight md:text-5xl md:leading-14">
          {t("title")}
        </h1>
        <p className="text-base text-muted md:text-lg">{t("subtitle")}</p>
      </div>
      <div className="max-w-190">
        <RequireCustomer loading={<Skeleton className="h-96 w-full rounded-2xl" />}>
          {(customer) => <AccountDetails customer={customer} />}
        </RequireCustomer>
      </div>
    </main>
  );
}
