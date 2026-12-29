"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { useQueryClient } from "@tanstack/react-query";
import { IconKey } from "@tabler/icons-react";
import { needsTwoFactor, type TeamMember } from "@terhal/contracts";
import type { TeamTwoFactor } from "@/components/staff/team/TeamScreen";
import { Badge } from "@/components/ui/Badge";
import { DropdownMenuItem } from "@/components/ui/DropdownMenu";
import { toast } from "@/components/ui/Toast";
import { adminApi, call, isApiError } from "@/lib/api";
import type { TeamApi } from "@/components/staff/team/teamApi";
import { StepUpDialog } from "./StepUpDialog";

// Whether their next sign in asks for a code. Staff without `team` or `pricing` never need one, whatever they set up
// before.
function TwoFactorBadge({ member }: { member: TeamMember }) {
  const t = useTranslations("admin.staff.twoFactor");
  if (!needsTwoFactor(member.permissions)) return <Badge tone="neutral">{t("notNeeded")}</Badge>;
  return member.twoFactorEnabled ? (
    <Badge tone="success">{t("on")}</Badge>
  ) : (
    <Badge tone="warning">{t("notSetUp")}</Badge>
  );
}

// What the Staff page shows about two-factor, and resetting it for someone who lost their phone. Only admins can, with
// a code of their own, so the dashboard's Team page has none of this.
export function useStaffTwoFactor(api: TeamApi) {
  const t = useTranslations("admin.staff.twoFactor");
  const client = useQueryClient();
  const [resetting, setResetting] = useState<TeamMember | null>(null);
  const nameOf = (member: TeamMember | null) =>
    member ? `${member.firstName} ${member.lastName}` : "";

  const reset = async (member: TeamMember, code: string) => {
    const refresh = () => client.invalidateQueries({ queryKey: api.membersKey });
    try {
      await call(
        adminApi.staff[":id"].reset["two-factor"].$post({
          param: { id: member.id },
          json: { code },
        }),
      );
    } catch (error) {
      // Either nothing happened, or it was reset and only the email failed: ask which, since the admin then has to tell
      // them.
      if (!isApiError(error) || error.code !== "SERVICE_UNAVAILABLE") throw error;
      const now = await call(adminApi.staff[":id"].$get({ param: { id: member.id } }));
      if (now.twoFactorEnabled) throw error;
      await refresh();
      toast.error(t("reset.emailFailed", { name: nameOf(member) }));
      return;
    }
    await refresh();
    toast.success(t("reset.done", { name: nameOf(member) }));
  };

  const twoFactor: TeamTwoFactor = {
    label: t("column"),
    badge: (member) => <TwoFactorBadge member={member} />,
    menuItem: (member) =>
      member.twoFactorEnabled && (
        <DropdownMenuItem onSelect={() => setResetting(member)}>
          <IconKey aria-hidden className="size-4" stroke={1.75} />
          {t("reset.action")}
        </DropdownMenuItem>
      ),
  };

  const dialog = (
    <StepUpDialog
      open={resetting !== null}
      onOpenChange={(open) => !open && setResetting(null)}
      title={t("reset.title", { name: nameOf(resetting) })}
      description={t("reset.description")}
      submitLabel={t("reset.submit")}
      onConfirm={async (code) => {
        if (resetting) await reset(resetting, code);
      }}
    />
  );

  return { twoFactor, dialog };
}
