"use client";

import { useState } from "react";
import { useFormatter, useNow, useTranslations } from "next-intl";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { motion } from "motion/react";
import {
  IconDotsVertical,
  IconKey,
  IconMail,
  IconSend,
  IconUserCheck,
  IconUserOff,
  IconX,
} from "@tabler/icons-react";
import type { AdminAccount, AdminInvitation } from "@terhal/contracts";
import { StepUpDialog } from "@/components/admin/StepUpDialog";
import { Avatar } from "@/components/staff/Avatar";
import { ConfirmDialog } from "@/components/staff/ConfirmDialog";
import { useTripDates } from "@/components/staff/trips/format";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/DropdownMenu";
import { AutoHeight, FadeText, fade } from "@/components/ui/Motion";
import { PageHeader } from "@/components/ui/PageHeader";
import { Skeleton, SkeletonLines } from "@/components/ui/Skeleton";
import {
  MotionTableRow,
  Table,
  TableBody,
  TableCell,
  TableEmpty,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/Table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/Tabs";
import { toast } from "@/components/ui/Toast";
import { useErrorMessage } from "@/lib/api";
import { cn } from "@/lib/cn";
import { useAdminSession } from "@/lib/session/sessions";
import { adminsApi } from "./adminsApi";
import { InviteAdminDialog } from "./InviteAdminDialog";

type Tab = "admins" | "invitations";

type Query<T> = { isPending: boolean; isError: boolean; error: unknown; data?: { data: T[] } };

// The admins and their open invitations, as an admins tab and an invitations tab, laid out like the Staff page
// (components/staff/team/TeamScreen.tsx). Admins aren't deleted: removing one deactivates them, which signs them out
// everywhere and can be undone.
export function AdminsScreen() {
  const t = useTranslations("admin.admins");
  const session = useAdminSession();
  const meId = session.status === "signed-in" ? session.user.id : undefined;
  const [tab, setTab] = useState<Tab>("admins");
  // The email the invite dialog opens with: empty for a new invitation, an invitation's for a new link.
  const [inviting, setInviting] = useState<string | null>(null);
  const admins = useQuery({ queryKey: adminsApi.adminsKey, queryFn: adminsApi.admins });
  const invitations = useQuery({
    queryKey: adminsApi.invitationsKey,
    queryFn: adminsApi.invitations,
  });
  const count = (value: number | undefined) =>
    value !== undefined && (
      <span className="ms-1.5 text-xs text-muted tabular-nums">
        <FadeText value={value} />
      </span>
    );

  return (
    <>
      <PageHeader
        title={t("title")}
        description={t("description")}
        actions={
          <Button onClick={() => setInviting("")}>
            <IconMail aria-hidden className="size-5" stroke={1.75} />
            {t("inviteAdmin")}
          </Button>
        }
      />
      <Tabs value={tab} onValueChange={(value) => setTab(value as Tab)}>
        <TabsList>
          <TabsTrigger value="admins">
            {t("admins")}
            {count(admins.data?.data.length)}
          </TabsTrigger>
          <TabsTrigger value="invitations">
            {t("invitations")}
            {count(invitations.data?.data.length)}
          </TabsTrigger>
        </TabsList>
      </Tabs>
      {tab === "admins" ? (
        <Admins query={admins} meId={meId} />
      ) : (
        <Invitations query={invitations} onInvite={(email) => setInviting(email)} />
      )}
      <InviteAdminDialog
        email={inviting}
        onOpenChange={(open) => !open && setInviting(null)}
        onSent={() => setTab("invitations")}
      />
    </>
  );
}

// A list's failure, on phones.
function CardsError({ message }: { message: string }) {
  return (
    <motion.li {...fade} className="py-10 text-center text-sm text-danger">
      {message}
    </motion.li>
  );
}

// What a menu item asked for, waiting for the admin's code.
type Pending = { kind: "deactivate" | "reactivate" | "resetTwoFactor"; admin: AdminAccount };

function Admins({ query, meId }: { query: Query<AdminAccount>; meId: string | undefined }) {
  const t = useTranslations("admin.admins");
  const list = useTranslations("staff.list");
  const errorMessage = useErrorMessage();
  const client = useQueryClient();
  const [pending, setPending] = useState<Pending | null>(null);
  const rows = query.data?.data;
  const columns = 5;
  const actions = (admin: AdminAccount) => ({
    isMe: admin.id === meId,
    onPick: (kind: Pending["kind"]) => setPending({ kind, admin }),
  });
  const name = pending ? `${pending.admin.firstName} ${pending.admin.lastName}` : "";

  return (
    <>
      {/* Phones: one card per admin. */}
      <AutoHeight className="md:hidden">
        <ul className="flex flex-col gap-3">
          {query.isPending ? (
            <AdminCardsLoading />
          ) : query.isError || !rows ? (
            <CardsError message={errorMessage(query.error)} />
          ) : (
            rows.map((admin) => <AdminCard key={admin.id} admin={admin} {...actions(admin)} />)
          )}
        </ul>
      </AutoHeight>

      <AutoHeight className="hidden md:block">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("columns.admin")}</TableHead>
              <TableHead>{t("columns.twoFactor")}</TableHead>
              <TableHead>{t("columns.lastActive")}</TableHead>
              <TableHead>{t("columns.status")}</TableHead>
              <TableHead>
                <span className="sr-only">{list("actions")}</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {query.isPending ? (
              <AdminRowsLoading />
            ) : query.isError || !rows ? (
              <TableEmpty columns={columns} title={errorMessage(query.error)} />
            ) : (
              rows.map((admin) => <AdminRow key={admin.id} admin={admin} {...actions(admin)} />)
            )}
          </TableBody>
        </Table>
      </AutoHeight>

      <StepUpDialog
        open={pending !== null}
        onOpenChange={(open) => !open && setPending(null)}
        title={pending ? t(`${pending.kind}.title`, { name }) : ""}
        description={pending ? t(`${pending.kind}.description`) : undefined}
        submitLabel={pending ? t(`${pending.kind}.submit`) : ""}
        tone={pending?.kind === "deactivate" ? "danger" : "primary"}
        onConfirm={async (code) => {
          if (!pending) return;
          const { kind, admin } = pending;
          await adminsApi[kind](admin.id, code);
          await client.invalidateQueries({ queryKey: adminsApi.adminsKey });
          toast.success(t(`${kind}.done`, { name: `${admin.firstName} ${admin.lastName}` }));
        }}
      />
    </>
  );
}

type AdminProps = {
  admin: AdminAccount;
  isMe: boolean;
  onPick: (kind: Pending["kind"]) => void;
};

function AdminName({ admin, isMe }: { admin: AdminAccount; isMe: boolean }) {
  const t = useTranslations("admin.admins");
  return (
    <div className="flex min-w-0 items-center gap-2.5">
      <Avatar firstName={admin.firstName} lastName={admin.lastName} />
      <div className="flex min-w-0 flex-col">
        <span className="truncate text-sm font-medium text-foreground">
          {admin.firstName} {admin.lastName}
          {isMe && <span className="ms-1.5 text-xs font-normal text-muted">{t("you")}</span>}
        </span>
        <span className="truncate text-xs text-muted" dir="ltr">
          {admin.email}
        </span>
      </div>
    </div>
  );
}

function useLastActive(admin: AdminAccount) {
  const t = useTranslations("admin.admins");
  const format = useFormatter();
  const now = useNow({ updateInterval: 60_000 });
  return admin.lastLoginAt ? format.relativeTime(new Date(admin.lastLoginAt), now) : t("never");
}

function AdminStatus({ admin }: { admin: AdminAccount }) {
  const t = useTranslations("admin.admins");
  return (
    <Badge tone={admin.status === "ACTIVE" ? "success" : "neutral"} dot>
      {t(`statuses.${admin.status}`)}
    </Badge>
  );
}

// Off only while a reset waits for the admin to set up a new authenticator.
function TwoFactor({ admin }: { admin: AdminAccount }) {
  const t = useTranslations("admin.admins");
  return admin.twoFactorEnabled ? (
    <Badge tone="success">{t("twoFactorOn")}</Badge>
  ) : (
    <Badge tone="warning">{t("twoFactorPending")}</Badge>
  );
}

function AdminMenu({ admin, isMe, onPick }: AdminProps) {
  const t = useTranslations("admin.admins");
  // No menu on your own row: the API won't let you deactivate yourself or reset your own two-factor.
  if (isMe) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" aria-label={t("menu", { name: admin.firstName })}>
          <IconDotsVertical aria-hidden className="size-4.5" stroke={1.75} />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        {admin.status === "ACTIVE" ? (
          <>
            <DropdownMenuItem onSelect={() => onPick("resetTwoFactor")}>
              <IconKey aria-hidden className="size-4" stroke={1.75} />
              {t("resetTwoFactor.action")}
            </DropdownMenuItem>
            <DropdownMenuItem destructive onSelect={() => onPick("deactivate")}>
              <IconUserOff aria-hidden className="size-4" stroke={1.75} />
              {t("deactivate.action")}
            </DropdownMenuItem>
          </>
        ) : (
          <DropdownMenuItem onSelect={() => onPick("reactivate")}>
            <IconUserCheck aria-hidden className="size-4" stroke={1.75} />
            {t("reactivate.action")}
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function AdminRow(props: AdminProps) {
  const { admin, isMe } = props;
  const lastActive = useLastActive(admin);
  return (
    <MotionTableRow {...fade} className={cn(admin.status === "INACTIVE" && "opacity-70")}>
      <TableCell>
        <AdminName admin={admin} isMe={isMe} />
      </TableCell>
      <TableCell>
        <TwoFactor admin={admin} />
      </TableCell>
      <TableCell className="whitespace-nowrap text-muted">{lastActive}</TableCell>
      <TableCell>
        <AdminStatus admin={admin} />
      </TableCell>
      <TableCell className="w-11 px-2">
        <AdminMenu {...props} />
      </TableCell>
    </MotionTableRow>
  );
}

function AdminCard(props: AdminProps) {
  const { admin, isMe } = props;
  const lastActive = useLastActive(admin);
  return (
    <motion.li
      {...fade}
      className={cn(
        "flex flex-col gap-3 rounded-xl border border-border bg-surface p-4",
        admin.status === "INACTIVE" && "opacity-70",
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <AdminName admin={admin} isMe={isMe} />
        <AdminMenu {...props} />
      </div>
      <TwoFactor admin={admin} />
      <div className="flex items-center justify-between gap-3 border-t border-border pt-3">
        <span className="text-xs text-muted">{lastActive}</span>
        <AdminStatus admin={admin} />
      </div>
    </motion.li>
  );
}

// The admins loading: rows shaped like them, so nothing moves when they arrive.
function AdminRowsLoading() {
  const t = useTranslations("common.ui");
  return (
    <>
      {[0, 1, 2].map((row) => (
        <motion.tr
          key={row}
          {...fade}
          className="border-b border-border"
          aria-hidden={row > 0 || undefined}
        >
          <TableCell>
            {row === 0 && <span className="sr-only">{t("loading")}</span>}
            <div className="flex items-center gap-2.5">
              <Skeleton className="size-8 shrink-0 rounded-full" />
              <SkeletonLines first={row % 2 ? "w-32" : "w-28"} second="w-40" />
            </div>
          </TableCell>
          <TableCell>
            <Skeleton className="h-5.5 w-12 rounded-full" />
          </TableCell>
          <TableCell>
            <Skeleton className="h-3.5 w-20" />
          </TableCell>
          <TableCell>
            <Skeleton className="h-5.5 w-18 rounded-full" />
          </TableCell>
          <TableCell className="w-11 px-2">
            <Skeleton className="size-8 rounded-lg" />
          </TableCell>
        </motion.tr>
      ))}
    </>
  );
}

function AdminCardsLoading() {
  return (
    <>
      {[0, 1].map((card) => (
        <motion.li
          key={card}
          {...fade}
          aria-hidden
          className="flex flex-col gap-3 rounded-xl border border-border bg-surface p-4"
        >
          <div className="flex items-center gap-2.5">
            <Skeleton className="size-8 rounded-full" />
            <SkeletonLines first="w-32" second="w-40" />
          </div>
          <Skeleton className="h-5.5 w-12 rounded-full" />
          <div className="flex items-center justify-between border-t border-border pt-3">
            <Skeleton className="h-3 w-20" />
            <Skeleton className="h-5.5 w-18 rounded-full" />
          </div>
        </motion.li>
      ))}
    </>
  );
}

function Invitations({
  query,
  onInvite,
}: {
  query: Query<AdminInvitation>;
  onInvite: (email: string) => void;
}) {
  const t = useTranslations("admin.admins");
  const list = useTranslations("staff.list");
  const errorMessage = useErrorMessage();
  const client = useQueryClient();
  const [revoking, setRevoking] = useState<AdminInvitation | null>(null);
  const columns = 4;
  const actions = (invitation: AdminInvitation) => ({
    // Inviting the same email again sends a new link and revokes the old one; it needs a code, so it goes through
    // the invite dialog.
    onResend: () => onInvite(invitation.email),
    onRevoke: () => setRevoking(invitation),
  });
  const inviteButton = (
    <Button variant="secondary" size="sm" onClick={() => onInvite("")}>
      {t("inviteAdmin")}
    </Button>
  );

  return (
    <>
      {/* Phones: one card per invitation. */}
      <AutoHeight className="md:hidden">
        <ul className="flex flex-col gap-3">
          {query.isPending ? (
            <InvitationCardsLoading />
          ) : query.isError || !query.data ? (
            <CardsError message={errorMessage(query.error)} />
          ) : query.data.data.length === 0 ? (
            <motion.li {...fade} className="flex flex-col items-center gap-0.5 py-10 text-center">
              <span className="text-base font-semibold text-foreground">{t("noInvitations")}</span>
              <span className="text-[0.8125rem] text-muted">{t("noInvitationsHint")}</span>
              <span className="pt-4">{inviteButton}</span>
            </motion.li>
          ) : (
            query.data.data.map((invitation) => (
              <InvitationCard
                key={invitation.id}
                invitation={invitation}
                {...actions(invitation)}
              />
            ))
          )}
        </ul>
      </AutoHeight>

      <AutoHeight className="hidden md:block">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("columns.email")}</TableHead>
              <TableHead>{t("columns.invitedBy")}</TableHead>
              <TableHead>{t("columns.expires")}</TableHead>
              <TableHead>
                <span className="sr-only">{list("actions")}</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {query.isPending ? (
              <InvitationRowsLoading />
            ) : query.isError || !query.data ? (
              <TableEmpty columns={columns} title={errorMessage(query.error)} />
            ) : query.data.data.length === 0 ? (
              <TableEmpty
                columns={columns}
                title={t("noInvitations")}
                description={t("noInvitationsHint")}
                action={inviteButton}
              />
            ) : (
              query.data.data.map((invitation) => (
                <InvitationRow
                  key={invitation.id}
                  invitation={invitation}
                  {...actions(invitation)}
                />
              ))
            )}
          </TableBody>
        </Table>
      </AutoHeight>

      <ConfirmDialog
        open={revoking !== null}
        onOpenChange={(open) => !open && setRevoking(null)}
        title={t("revokeTitle")}
        description={t("revokeDescription", { email: revoking?.email ?? "" })}
        confirmLabel={t("revoke")}
        tone="danger"
        onConfirm={async () => {
          if (!revoking) return;
          await adminsApi.revoke(revoking.id);
          await client.invalidateQueries({ queryKey: adminsApi.invitationsKey });
          toast.success(t("revoked"));
        }}
      />
    </>
  );
}

type InvitationProps = {
  invitation: AdminInvitation;
  onResend: () => void;
  onRevoke: () => void;
};

function InvitationMenu({ invitation, onResend, onRevoke }: InvitationProps) {
  const t = useTranslations("admin.admins");
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" aria-label={t("menu", { name: invitation.email })}>
          <IconDotsVertical aria-hidden className="size-4.5" stroke={1.75} />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuItem onSelect={onResend}>
          <IconSend aria-hidden className="size-4" stroke={1.75} />
          {t("resend")}
        </DropdownMenuItem>
        <DropdownMenuItem destructive onSelect={onRevoke}>
          <IconX aria-hidden className="size-4" stroke={1.75} />
          {t("revoke")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// The first admin's invitation came from the seed, before any admin existed.
function useInvitedBy(invitation: AdminInvitation) {
  const t = useTranslations("admin.admins");
  return invitation.invitedBy?.name ?? t("seeded");
}

function InvitationRow(props: InvitationProps) {
  const { invitation } = props;
  const { day } = useTripDates();
  const invitedBy = useInvitedBy(invitation);
  return (
    <MotionTableRow {...fade}>
      <TableCell className="font-medium" dir="ltr">
        {invitation.email}
      </TableCell>
      <TableCell className="text-muted">{invitedBy}</TableCell>
      <TableCell className="whitespace-nowrap text-muted">{day(invitation.expiresAt)}</TableCell>
      <TableCell className="w-11 px-2">
        <InvitationMenu {...props} />
      </TableCell>
    </MotionTableRow>
  );
}

function InvitationCard(props: InvitationProps) {
  const { invitation } = props;
  const t = useTranslations("admin.admins");
  const { day } = useTripDates();
  const invitedBy = useInvitedBy(invitation);
  return (
    <motion.li
      {...fade}
      className="flex flex-col gap-3 rounded-xl border border-border bg-surface p-4"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="min-w-0 truncate text-sm font-medium text-foreground" dir="ltr">
          {invitation.email}
        </span>
        <InvitationMenu {...props} />
      </div>
      <div className="flex items-center justify-between gap-3 border-t border-border pt-3 text-xs text-muted">
        <span>{invitedBy}</span>
        <span>
          {t("columns.expires")} {day(invitation.expiresAt)}
        </span>
      </div>
    </motion.li>
  );
}

function InvitationRowsLoading() {
  const t = useTranslations("common.ui");
  return (
    <>
      {[0, 1].map((row) => (
        <motion.tr
          key={row}
          {...fade}
          className="border-b border-border"
          aria-hidden={row > 0 || undefined}
        >
          <TableCell>
            {row === 0 && <span className="sr-only">{t("loading")}</span>}
            <Skeleton className={cn("h-3.5", row % 2 ? "w-44" : "w-52")} />
          </TableCell>
          <TableCell>
            <Skeleton className="h-3.5 w-24" />
          </TableCell>
          <TableCell>
            <Skeleton className="h-3.5 w-20" />
          </TableCell>
          <TableCell className="w-11 px-2">
            <Skeleton className="size-8 rounded-lg" />
          </TableCell>
        </motion.tr>
      ))}
    </>
  );
}

function InvitationCardsLoading() {
  return (
    <>
      {[0, 1].map((card) => (
        <motion.li
          key={card}
          {...fade}
          aria-hidden
          className="flex flex-col gap-3 rounded-xl border border-border bg-surface p-4"
        >
          <Skeleton className="h-3.5 w-48" />
          <div className="flex items-center justify-between border-t border-border pt-3">
            <Skeleton className="h-3 w-24" />
            <Skeleton className="h-3 w-28" />
          </div>
        </motion.li>
      ))}
    </>
  );
}
