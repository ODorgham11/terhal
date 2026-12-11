"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import type { Customer } from "@terhal/contracts";
import { CodeInput } from "@/components/ui/CodeInput";
import { Field } from "@/components/ui/Field";
import { toast } from "@/components/ui/Toast";
import { call, siteApi, useErrorMessage } from "@/lib/api";
import { Shake } from "@/components/site/motion";
import { AuthActions, AuthHeading, Rise } from "./AuthFrame";

// The 6-digit code that confirms a new account (by email or on WhatsApp). Confirming signs the customer in.
export function CodeStep({
  identifier,
  title,
  body,
  eyebrow,
  onBack,
  onVerified,
}: {
  identifier: string;
  title: string;
  body: React.ReactNode;
  eyebrow?: React.ReactNode;
  onBack?: () => void;
  onVerified: (customer: Customer) => void;
}) {
  const t = useTranslations("site.auth.code");
  const errorMessage = useErrorMessage();
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [failures, setFailures] = useState(0);

  const verify = async (value = code) => {
    if (!/^\d{6}$/.test(value)) return setError(t("required"));
    setBusy(true);
    setError(null);
    try {
      onVerified(await call(siteApi.auth.verify.$post({ json: { identifier, code: value } })));
    } catch (failure) {
      setError(errorMessage(failure));
      setFailures((count) => count + 1);
      setCode("");
    } finally {
      setBusy(false);
    }
  };

  const resend = async () => {
    try {
      await call(siteApi.auth.verify.resend.$post({ json: { identifier } }));
      toast.success(t("resent"));
    } catch (failure) {
      toast.error(errorMessage(failure));
    }
  };

  return (
    <form
      noValidate
      className="flex flex-col gap-5"
      onSubmit={(event) => {
        event.preventDefault();
        void verify();
      }}
    >
      <AuthHeading eyebrow={eyebrow} title={title} body={body} />
      <Rise order={0}>
        <Shake trigger={failures}>
          <Field label={t("label")} error={error ?? undefined}>
            <CodeInput
              value={code}
              onChange={setCode}
              onComplete={(value) => void verify(value)}
              autoFocus
            />
          </Field>
        </Shake>
      </Rise>
      <Rise order={1}>
        <button
          type="button"
          onClick={() => void resend()}
          className="text-sm font-medium text-primary hover:underline"
        >
          {t("resend")}
        </button>
      </Rise>
      <AuthActions onBack={onBack} label={t("submit")} busy={busy} />
    </form>
  );
}
