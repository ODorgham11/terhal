"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { useQueryClient } from "@tanstack/react-query";
import { IconMail } from "@tabler/icons-react";
import { CodeStep } from "@/components/admin/CodeStep";
import { Button } from "@/components/ui/Button";
import { Dialog, DialogClose, DialogContent, DialogFooter } from "@/components/ui/Dialog";
import { Field } from "@/components/ui/Field";
import { Input } from "@/components/ui/Input";
import { toast } from "@/components/ui/Toast";
import { adminsApi } from "./adminsApi";

type Props = {
  // The email to invite, or null while closed. An empty string asks for one; an invitation's email (sending a new
  // link) skips straight to the code.
  email: string | null;
  onOpenChange: (open: boolean) => void;
  onSent?: () => void;
};

// Two steps, one input each: who to invite, then a current code from your authenticator, which the API asks for.
export function InviteAdminDialog({ email, onOpenChange, onSent }: Props) {
  const t = useTranslations("admin.admins.invite");
  const open = email !== null;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={t("title")} description={t("description")} className="max-w-md">
        {open && (
          <InviteSteps
            initialEmail={email}
            onSent={() => {
              onOpenChange(false);
              onSent?.();
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function InviteSteps({ initialEmail, onSent }: { initialEmail: string; onSent: () => void }) {
  const t = useTranslations("admin.admins.invite");
  const fields = useTranslations("common.fields");
  const client = useQueryClient();
  const [email, setEmail] = useState(initialEmail);
  const [step, setStep] = useState<"email" | "code">(initialEmail ? "code" : "email");
  const valid = /^\S+@\S+\.\S+$/.test(email.trim());

  if (step === "code") {
    return (
      <div className="flex flex-col gap-4">
        <p className="text-sm text-muted">
          {t.rich("to", {
            email: () => (
              <span className="font-medium text-foreground" dir="ltr">
                {email.trim()}
              </span>
            ),
          })}
        </p>
        <CodeStep
          submitLabel={t("submit")}
          onSubmit={async (code) => {
            const sent = await adminsApi.invite(email.trim(), code);
            await client.invalidateQueries({ queryKey: adminsApi.invitationsKey });
            toast.success(t("sent", { email: sent.email }));
            onSent();
          }}
        />
        <Button variant="link" className="self-center" onClick={() => setStep("email")}>
          {t("changeEmail")}
        </Button>
      </div>
    );
  }

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (valid) setStep("code");
      }}
    >
      <Field label={fields("email")}>
        <Input
          type="email"
          dir="ltr"
          autoComplete="off"
          autoFocus
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          startAdornment={<IconMail aria-hidden className="size-4.5" stroke={1.75} />}
        />
      </Field>
      <DialogFooter>
        <DialogClose asChild>
          <Button variant="secondary">{t("cancel")}</Button>
        </DialogClose>
        <Button type="submit" disabled={!valid}>
          {t("next")}
        </Button>
      </DialogFooter>
    </form>
  );
}
