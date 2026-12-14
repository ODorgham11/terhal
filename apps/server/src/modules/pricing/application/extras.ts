import {
  auditActions,
  DEFAULT_EXTRA_STOP_RATE,
  DEFAULT_WAITING_HOUR_RATE,
  WAITING_INCLUDED_MINUTES,
  type ExtraRates,
  type UpdateExtraRates,
} from "@terhal/contracts";
import type { Prisma } from "../../../../generated/prisma/client";
import { prisma } from "../../../platform/db/prisma";
import { recordAudit, type AuditActor } from "../../audit/index";

type Client = typeof prisma | Prisma.TransactionClient;

// The rates for extras (docs/decisions.md, Extras): the saved row, or the defaults until the owner saves one.
export const extraRates = async (client: Client = prisma): Promise<ExtraRates> => {
  const row = await client.extraRates.findUnique({ where: { id: 1 } });
  return {
    extraStop: row?.extraStop.toFixed(2) ?? DEFAULT_EXTRA_STOP_RATE,
    waitingHour: row?.waitingHour.toFixed(2) ?? DEFAULT_WAITING_HOUR_RATE,
    includedWaitingMinutes: WAITING_INCLUDED_MINUTES,
    updatedAt: row?.updatedAt.toISOString() ?? null,
  };
};

// Saves new rates, audited when they change. Trips already booked keep the rates they were booked with.
export const setExtraRates = async (input: UpdateExtraRates, actor: AuditActor) =>
  prisma.$transaction(async (tx) => {
    const before = await extraRates(tx);
    await tx.extraRates.upsert({
      where: { id: 1 },
      create: { id: 1, ...input },
      update: input,
    });
    if (before.extraStop !== input.extraStop || before.waitingHour !== input.waitingHour) {
      await recordAudit(
        {
          ...actor,
          action: auditActions.EXTRA_RATES_UPDATED,
          entityType: "ExtraRates",
          entityId: "1",
          before: { extraStop: before.extraStop, waitingHour: before.waitingHour },
          after: input,
        },
        tx,
      );
    }
    return extraRates(tx);
  });
