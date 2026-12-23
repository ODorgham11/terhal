"use client";

import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import { useQueryClient } from "@tanstack/react-query";
import { IconShieldLock } from "@tabler/icons-react";
import type { StaffTwoFactorChallenge } from "@terhal/contracts";
import { Authenticator } from "@/components/auth/Authenticator";
import { CodeStep } from "@/components/auth/CodeStep";
import { call, staffApi } from "@/lib/api";
import { sessionKey } from "@/lib/session/sessions";
import { AuthCard, AuthIcon } from "./AuthCard";

type Props = {
  // What the API answered instead of a session: enter a code, or set up an authenticator first.
  step: StaffTwoFactorChallenge["twoFactor"];
  onSignedIn: () => void;
  // The way out, e.g. when the 5 minutes the API gives this step ran out.
  back: ReactNode;
};

// The second half of signing in, for staff whose permissions need two-factor. After the password, and after accepting an
// invitation.
export function TwoFactorStep({ step, onSignedIn, back }: Props) {
  const t = useTranslations("staff.auth.twoFactor");
  const client = useQueryClient();
  const setup = step === "setup";

  return (
    <AuthCard
      title={setup ? t("setupTitle") : t("codeTitle")}
      description={setup ? t("setupDescription") : t("codeDescription")}
      icon={
        <AuthIcon tone="primary">
          <IconShieldLock className="size-5.5" stroke={1.75} />
        </AuthIcon>
      }
    >
      {setup && (
        <>
          <Authenticator
            queryKey={["staff", "two-factor", "setup"]}
            load={() => call(staffApi.auth["two-factor"].setup.$post())}
          />
          <p className="text-center text-xs text-muted">{t("oldEntry")}</p>
        </>
      )}
      <CodeStep
        submitLabel={setup ? t("finish") : t("verify")}
        onSubmit={async (code) => {
          const staff = await (setup
            ? call(staffApi.auth["two-factor"].setup.confirm.$post({ json: { code } }))
            : call(staffApi.auth["two-factor"].verify.$post({ json: { code } })));
          client.setQueryData(sessionKey("staff"), { status: "signed-in", user: staff });
          onSignedIn();
        }}
      />
      {!setup && <p className="text-center text-xs text-muted">{t("lostPhone")}</p>}
      {back}
    </AuthCard>
  );
}
