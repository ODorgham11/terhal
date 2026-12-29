import type { Notification } from "../../../../generated/prisma/client";
import { prisma } from "../../../platform/db/prisma";
import { sendEmail } from "../../../platform/email/email";
import { sendWhatsAppTemplate } from "../../../platform/whatsapp/whatsapp";
import { renderNotification, type NoticeData } from "../domain/templates";
import { whatsappNotice } from "./whatsapp";
import { dashboardTripLink, tripLink } from "./trips";

// Sends one delivery (N4), by email or on WhatsApp. Runs as a job, at least once: a row that's no longer pending is left
// alone, and Resend's idempotency key (the delivery's id) makes a retry after an email that went through but wasn't
// recorded a no-op. WhatsApp has no such key, so a retry after a send that timed out may repeat the message: rare, and
// better than losing it. Every attempt is counted on the row with its error; the last one marks it FAILED, until then it
// stays PENDING.

const email = async (deliveryId: string, recipient: string, notification: Notification) => {
  const data = notification.data as unknown as NoticeData;
  // Only trip notices are emailed: a car's milestone and a licence's expiry have no deliveries.
  if (notification.kind === "CAR_MILESTONE" || notification.kind === "LICENSE_EXPIRING") {
    throw new Error(`${notification.kind} is never emailed.`);
  }
  const { html } = renderNotification(notification.kind, notification.locale, data);
  // A branded trip's email comes from the brand (its domain verified with Resend); otherwise from Terhal's address.
  const brand = data.brand;
  return sendEmail(recipient, notification.title, notification.body, {
    html,
    idempotencyKey: `delivery-${deliveryId}`,
    ...(brand && {
      from: `${brand.nameEn} <${brand.senderEmail}>`,
      ...(brand.replyTo && { replyTo: brand.replyTo }),
    }),
  });
};

// Staff open the trip in the dashboard and hear from Terhal's number; the booker opens it on the site and hears from the
// brand's number when it has one.
const whatsapp = async (_deliveryId: string, recipient: string, notification: Notification) => {
  const data = notification.data as unknown as NoticeData;
  const forStaff = notification.staffId !== null;
  const link = forStaff ? dashboardTripLink(data.tripId) : (data.link ?? tripLink(data.tripId));
  const notice = whatsappNotice(notification.kind, notification.locale, data, link);
  if (!notice) throw new Error(`No WhatsApp template for ${notification.kind}.`);
  return sendWhatsAppTemplate({
    to: recipient,
    template: notice.template,
    locale: notification.locale,
    parameters: notice.parameters,
    from: forStaff ? null : (data.brand?.whatsappPhoneNumberId ?? null),
  });
};

export interface Attempt {
  // No retry follows this one if it fails.
  final: boolean;
}

export const deliver = async (
  deliveryId: string,
  attempt: Attempt,
  now = () => new Date(),
): Promise<"sent" | "skipped"> => {
  const delivery = await prisma.notificationDelivery.findUnique({
    where: { id: deliveryId },
    include: { notification: true },
  });
  if (delivery?.status !== "PENDING" || delivery.channel === "IN_APP" || !delivery.recipient) {
    return "skipped";
  }
  const recipient = delivery.recipient;

  await prisma.notificationDelivery.update({
    where: { id: deliveryId },
    data: { attempts: { increment: 1 } },
  });

  const channel = delivery.channel === "EMAIL" ? email : whatsapp;
  try {
    const providerId = await channel(deliveryId, recipient, delivery.notification);
    await prisma.notificationDelivery.update({
      where: { id: deliveryId },
      data: { status: "SENT", sentAt: now(), providerId: providerId ?? null, failureReason: null },
    });
    return "sent";
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    await prisma.notificationDelivery.update({
      where: { id: deliveryId },
      data: {
        failureReason: reason.slice(0, 1000),
        ...(attempt.final && { status: "FAILED", failedAt: now() }),
      },
    });
    throw error;
  }
};
