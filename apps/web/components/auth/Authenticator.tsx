"use client";

import { useTranslations } from "next-intl";
import { useQuery } from "@tanstack/react-query";
import type { TotpSetup } from "@terhal/contracts";
import type { z } from "zod";
import { QrCode } from "@/components/ui/QrCode";
import { Skeleton } from "@/components/ui/Skeleton";
import { useErrorMessage } from "@/lib/api";

type Props = {
  queryKey: string[];
  // Asks the API for the secret to set up.
  load: () => Promise<z.infer<typeof TotpSetup>>;
};

// Setting up an authenticator app: the QR code to scan, and the secret for typing in by hand. Asked for once while it's
// on screen and forgotten with it, so a later setup never shows this one's secret.
export function Authenticator({ queryKey, load }: Props) {
  const t = useTranslations("common.authenticator");
  const errorMessage = useErrorMessage();
  const setup = useQuery({
    queryKey,
    queryFn: load,
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
  });
  if (setup.isPending) return <Skeleton className="mx-auto size-48" />;
  if (setup.isError) return <p className="text-sm text-danger">{errorMessage(setup.error)}</p>;
  return (
    <div className="flex flex-col items-center gap-3">
      <QrCode value={setup.data.uri} label={t("qrLabel")} />
      <p className="text-center text-xs text-muted">{t("manual")}</p>
      <code
        dir="ltr"
        className="rounded-md bg-surface-muted px-3 py-1.5 font-mono text-sm tracking-wider break-all"
      >
        {setup.data.secret}
      </code>
    </div>
  );
}
