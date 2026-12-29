import { beforeEach, describe, expect, it, vi } from "vitest";
import { deliver } from "../../../src/modules/notifications/application/delivery";
import { fireReminder } from "../../../src/modules/notifications/application/reminders";
import { whatsappNotice } from "../../../src/modules/notifications/application/whatsapp";
import type { NoticeData } from "../../../src/modules/notifications/domain/templates";
import { prisma } from "../../../src/platform/db/prisma";
import { sendEmail } from "../../../src/platform/email/email";
import {
  templateParameters,
  whatsappTemplates,
  type UtilityTemplate,
} from "../../../src/platform/whatsapp/templates";
import { sendWhatsAppTemplate } from "../../../src/platform/whatsapp/whatsapp";
import { resetDatabase } from "../../support/database";
import { resetRedis } from "../../support/redis";
import {
  act,
  bookedTrip,
  emailGuest,
  fleet,
  json,
  signedInCustomer,
  pickupIn,
  pins,
  staffBook,
  tripWorld,
  tripsStaff,
  verifiedGuest,
  type Agent,
  type TripWorld,
} from "../../support/trips";

// WhatsApp messages (N3): the approved templates, and who gets which, from which number.

vi.mock("../../../src/platform/email/email", () => ({ sendEmail: vi.fn() }));
vi.mock("../../../src/platform/whatsapp/whatsapp", () => ({
  sendWhatsAppTemplate: vi.fn(() => Promise.resolve("wamid.1")),
  sendWhatsAppCode: vi.fn(() => Promise.resolve()),
}));

beforeEach(async () => {
  vi.mocked(sendEmail).mockReset();
  vi.mocked(sendWhatsAppTemplate).mockClear();
  await Promise.all([resetDatabase(), resetRedis()]);
});

const utility = whatsappTemplates.filter(
  (template): template is UtilityTemplate => template.category === "UTILITY",
);

describe("the templates", () => {
  it.each(utility.map((template) => [template.name, template] as const))(
    "%s keeps to Meta's rules in both languages",
    (_name, template) => {
      expect(template.name).toMatch(/^[a-z0-9_]{1,512}$/);
      const en = templateParameters(template.body.en);
      expect(new Set(templateParameters(template.body.ar))).toEqual(new Set(en));
      for (const body of [template.body.en, template.body.ar]) {
        expect(body.length).toBeLessThanOrEqual(1024);
        // Never starts or ends with a parameter, and two never touch.
        expect(body.trimStart()).not.toMatch(/^\{\{/);
        expect(body.trimEnd()).not.toMatch(/\}\}[.!]?$/);
        expect(body).not.toMatch(/\}\}\s*\{\{/);
        // Lowercase names, each with an example.
        for (const name of templateParameters(body)) expect(name).toMatch(/^[a-z_]+$/);
      }
      expect(Object.keys(template.examples.en).sort()).toEqual([...new Set(en)].sort());
      expect(Object.keys(template.examples.ar).sort()).toEqual([...new Set(en)].sort());
    },
  );

  it("have unique names", () => {
    const names = whatsappTemplates.map((template) => template.name);
    expect(new Set(names).size).toBe(names.length);
  });
});

describe("filling a template", () => {
  const data: NoticeData = {
    tripId: "trip1",
    code: "TRH-2BW7RN",
    name: "Mona",
    client: "Mona Adel",
    pickupAt: "2026-12-04T07:30:00.000Z",
    pickup: { en: "Degla", ar: "دجلة" },
    dropoff: { en: "Smouha", ar: "سموحة" },
    price: "1850.00",
    reason: null,
    assignment: null,
    link: "https://terhal.co/trips/trip1",
    brand: null,
  };

  it("fills every parameter, on one line, with nothing left empty", () => {
    for (const kind of ["BOOKING_RECEIVED", "PRICE_PROPOSED", "TRIP_CANCELLED"] as const) {
      for (const locale of ["en", "ar"] as const) {
        const notice = whatsappNotice(kind, locale, data, "https://terhal.co/trips/trip1");
        if (!notice) throw new Error(`No template for ${kind}.`);
        expect(Object.keys(notice.parameters).sort()).toEqual(
          [...new Set(templateParameters(notice.template.body[locale]))].sort(),
        );
        for (const value of Object.values(notice.parameters)) expect(value.trim()).not.toBe("");
      }
    }
  });

  it("speaks as the brand, and says what's still to come", () => {
    const brand = {
      nameEn: "Alex Limousine",
      nameAr: "أليكس ليموزين",
      senderEmail: "reservations@alexlimousine.com",
      replyTo: null,
      phone: null,
      website: null,
    };
    const notice = whatsappNotice("TRIP_CONFIRMED", "en", { ...data, brand }, "link");
    expect(notice?.parameters).toMatchObject({
      brand: "Alex Limousine",
      assignment: "we'll send their details once they're assigned.",
    });
    expect(notice?.parameters).not.toHaveProperty("price");
    expect(whatsappNotice("TRIP_CANCELLED", "ar", data, "link")?.parameters.reason).toBe(
      "لم يُذكر",
    );
  });

  it("tells staff who cancelled a trip, and why", () => {
    expect(whatsappNotice("CANCELLED_BY_BOOKER", "en", data, "link")?.parameters.reason).toBe(
      "the customer cancelled it",
    );
    expect(
      whatsappNotice("CANCELLED_BY_SYSTEM", "en", { ...data, reason: "NOT_CONFIRMED" }, "link")
        ?.parameters.reason,
    ).toBe("cancelled automatically: it wasn't confirmed before its pickup time");
  });

  it("isn't sent for notices nobody needs to act on soon", () => {
    expect(whatsappNotice("PRICE_ACCEPTED", "en", data, "link")).toBeNull();
    expect(whatsappNotice("REPORT_SUBMITTED", "en", data, "link")).toBeNull();
  });
});

const whatsappDeliveries = (recipient?: string) =>
  prisma.notificationDelivery.findMany({
    where: { channel: "WHATSAPP", ...(recipient && { recipient }) },
    include: { notification: true },
    orderBy: { createdAt: "asc" },
  });

const lastSent = () => vi.mocked(sendWhatsAppTemplate).mock.calls.at(-1)?.[0];

describe("sending", () => {
  let world: TripWorld;
  beforeEach(async () => {
    world = await tripWorld();
  });

  it("messages a booker whose phone is verified, as well as emailing them", async () => {
    const { customer, agent } = await signedInCustomer();
    await prisma.customer.update({
      where: { id: customer.id },
      data: { phoneVerifiedAt: new Date() },
    });
    const { trip } = await bookedTrip(agent, world);

    const [delivery] = await whatsappDeliveries(customer.phone);
    if (!delivery) throw new Error("No WhatsApp delivery.");
    expect(delivery.notification.kind).toBe("BOOKING_RECEIVED");
    expect(
      await prisma.notificationDelivery.count({
        where: { notificationId: delivery.notificationId, channel: "EMAIL" },
      }),
    ).toBe(1);

    expect(await deliver(delivery.id, { final: true })).toBe("sent");
    expect(lastSent()).toMatchObject({
      to: customer.phone,
      locale: "ar",
      from: null,
      template: { name: "booking_received" },
      parameters: { name: "Mona", brand: "ترحال", code: trip.code },
    });
    expect(lastSent()?.parameters.link).toMatch(new RegExp(`/trips/${trip.id}$`));
    const sent = await prisma.notificationDelivery.findUniqueOrThrow({
      where: { id: delivery.id },
    });
    expect(sent).toMatchObject({ status: "SENT", providerId: "wamid.1" });
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("only emails a booker whose phone isn't verified", async () => {
    const { agent } = await signedInCustomer();
    await bookedTrip(agent, world);
    expect(await whatsappDeliveries()).toHaveLength(0);
  });

  it("messages a verified guest", async () => {
    const { session, agent } = await verifiedGuest();
    await bookedTrip(agent, world);
    expect(await whatsappDeliveries(session.phone)).toHaveLength(1);
  });

  it("only emails a guest who confirmed their email: the phone they typed could be anyone's", async () => {
    const { session, agent } = await emailGuest();
    const { trip } = await bookedTrip(agent, world);
    const { agent: staff } = await tripsStaff();
    expect((await act(staff, trip.id, "confirm")).status).toBe(200);

    expect(await whatsappDeliveries(session.phone)).toHaveLength(0);
    expect(
      await prisma.notificationDelivery.count({
        where: { channel: "EMAIL", recipient: session.email },
      }),
    ).toBe(2);
  });

  // Every notice a booker can get on the way, reminders included, with a rider who isn't the booker.
  it.each(["EMAIL", "WHATSAPP"] as const)(
    "over a whole trip, puts a guest confirmed by %s on WhatsApp only if that's what they confirmed",
    async (channel) => {
      const rider = "+201000000077";
      const { session, agent } = channel === "EMAIL" ? await emailGuest() : await verifiedGuest();
      const { trip } = await bookedTrip(agent, world, {
        classId: world.vip.id,
        expectedPrice: undefined,
        pickupDate: pickupIn(48).toISOString(),
        clientName: "Nada Samir",
        clientPhone: rider,
      });
      const { agent: staff } = await tripsStaff();
      const remind = async (kind: "PRICE" | "PICKUP") => {
        const row = await prisma.notificationReminder.findUniqueOrThrow({
          where: { tripId_kind: { tripId: trip.id, kind } },
        });
        if (!row.dueAt) throw new Error(`No ${kind} reminder is due.`);
        await fireReminder(trip.id, kind, row.dueAt, row.dueAt);
      };

      expect((await act(staff, trip.id, "price", { totalPrice: "1800" })).status).toBe(200);
      await remind("PRICE");
      const accepted = await agent.request(`/v1/site/trips/${trip.id}/price/accept`, {
        method: "POST",
        json: { expectedPrice: "1800.00" },
      });
      expect(accepted.status).toBe(200);
      expect((await act(staff, trip.id, "confirm")).status).toBe(200);
      const { driver, vehicle } = await fleet();
      const assigned = await staff.request(`/v1/staff/trips/${trip.id}/assignment`, {
        method: "PUT",
        json: { driverId: driver.id, vehicleId: vehicle.id },
      });
      expect(assigned.status).toBe(200);
      await remind("PICKUP");
      expect((await act(staff, trip.id, "cancel", { reason: "NO_VEHICLE" })).status).toBe(200);

      const notices = [
        "BOOKING_RECEIVED",
        "PRICE_PROPOSED",
        "PRICE_REMINDER",
        "TRIP_CONFIRMED",
        "DRIVER_ASSIGNED",
        "TRIP_REMINDER",
        "TRIP_CANCELLED",
      ];
      const toGuest = await prisma.notificationDelivery.findMany({
        where: { notification: { guestSessionId: session.id } },
        include: { notification: true },
      });
      const kindsOn = (on: "EMAIL" | "WHATSAPP") =>
        toGuest.filter((row) => row.channel === on).map((row) => row.notification.kind);
      expect(kindsOn("EMAIL").sort()).toEqual([...notices].sort());
      expect(kindsOn("WHATSAPP").sort()).toEqual(channel === "WHATSAPP" ? [...notices].sort() : []);
      // Nobody confirmed the rider's number, and an email guest didn't confirm theirs.
      expect(await whatsappDeliveries(rider)).toHaveLength(0);
      expect(await whatsappDeliveries(session.phone)).toHaveLength(
        channel === "WHATSAPP" ? notices.length : 0,
      );
    },
  );

  it("sends a branded trip's messages from the brand's own number", async () => {
    const { agent: staff } = await tripsStaff(["trips", "team"]);
    const response = await staff.request("/v1/staff/brands", {
      method: "POST",
      json: {
        nameEn: "Alex Limousine",
        nameAr: "أليكس ليموزين",
        senderEmail: "reservations@alexlimousine.com",
        whatsappPhoneNumberId: "109876543210987",
      },
    });
    expect(response.status).toBe(201);
    const brand = await json<{ id: string; whatsappPhoneNumberId: string }>(response);
    expect(brand.whatsappPhoneNumberId).toBe("109876543210987");

    const { customer } = await signedInCustomer();
    await prisma.customer.update({
      where: { id: customer.id },
      data: { phoneVerifiedAt: new Date() },
    });
    const booked = await staffBook(staff, {
      classId: world.economy.id,
      car: "SEDAN",
      pickup: pins.degla,
      dropoff: pins.smouha,
      pickupDate: pickupIn(24).toISOString(),
      passengers: 2,
      brandId: brand.id,
      customerId: customer.id,
    });
    expect(booked.status).toBe(201);

    const [delivery] = await whatsappDeliveries(customer.phone);
    if (!delivery) throw new Error("No WhatsApp delivery.");
    await deliver(delivery.id, { final: true });
    expect(lastSent()).toMatchObject({
      from: "109876543210987",
      template: { name: "booked_by_staff" },
      parameters: { brand: "أليكس ليموزين" },
    });
  });

  it("refuses a sender that isn't a Meta phone number id", async () => {
    const { agent: staff } = await tripsStaff(["team"]);
    const response = await staff.request("/v1/staff/brands", {
      method: "POST",
      json: {
        nameEn: "Alex Limousine",
        nameAr: "أليكس ليموزين",
        senderEmail: "reservations@alexlimousine.com",
        whatsappPhoneNumberId: "+20 122 000 5678",
      },
    });
    expect(response.status).toBe(400);
  });

  it("messages staff with a phone, from Terhal's number, with the dashboard's link", async () => {
    const { staff: withPhone } = await tripsStaff(["trips"], "ops@terhal.co");
    await prisma.staff.update({ where: { id: withPhone.id }, data: { phone: "+201000000111" } });
    await tripsStaff(["trips"], "nophone@terhal.co");
    const { agent } = await signedInCustomer();
    const { trip } = await bookedTrip(agent, world);

    const deliveries = await whatsappDeliveries("+201000000111");
    expect(deliveries.map((row) => row.notification.kind)).toEqual(["NEW_BOOKING"]);
    expect(await whatsappDeliveries()).toHaveLength(1);

    const [delivery] = deliveries;
    if (!delivery) throw new Error("No WhatsApp delivery.");
    await deliver(delivery.id, { final: true });
    expect(lastSent()).toMatchObject({
      to: "+201000000111",
      from: null,
      template: { name: "staff_new_booking" },
      parameters: { code: trip.code, brand: "ترحال" },
    });
    expect(lastSent()?.parameters.link).toMatch(new RegExp(`dashboard.*/trips/${trip.id}$`));
  });

  it("records a refusal and retries it", async () => {
    const { customer, agent } = await signedInCustomer();
    await prisma.customer.update({
      where: { id: customer.id },
      data: { phoneVerifiedAt: new Date() },
    });
    await bookedTrip(agent, world);
    const [delivery] = await whatsappDeliveries();
    if (!delivery) throw new Error("No WhatsApp delivery.");

    vi.mocked(sendWhatsAppTemplate).mockRejectedValueOnce(new Error("WhatsApp refused"));
    await expect(deliver(delivery.id, { final: false })).rejects.toThrow("WhatsApp refused");
    expect(
      await prisma.notificationDelivery.findUniqueOrThrow({ where: { id: delivery.id } }),
    ).toMatchObject({ status: "PENDING", attempts: 1, failureReason: "WhatsApp refused" });
    expect(await deliver(delivery.id, { final: false })).toBe("sent");
  });
});

describe("the driver's report link", () => {
  let staff: Agent;
  let world: TripWorld;
  beforeEach(async () => {
    world = await tripWorld();
    staff = (await tripsStaff(["trips", "fleet"])).agent;
  });

  it("is sent to the driver on WhatsApp", async () => {
    const { agent } = await signedInCustomer();
    const { trip } = await bookedTrip(agent, world);
    const send = () =>
      staff.request(`/v1/staff/trips/${trip.id}/report-link/whatsapp?locale=en`, {
        method: "POST",
      });
    expect((await send()).status).toBe(409);

    const { driver, vehicle } = await fleet();
    expect((await act(staff, trip.id, "confirm")).status).toBe(200);
    const assigned = await staff.request(`/v1/staff/trips/${trip.id}/assignment`, {
      method: "PUT",
      json: { driverId: driver.id, vehicleId: vehicle.id },
    });
    expect(assigned.status).toBe(200);
    const link = await json<{ url: string }>(
      await staff.request(`/v1/staff/trips/${trip.id}/report-link`),
    );

    expect((await send()).status).toBe(204);
    expect(lastSent()).toMatchObject({
      to: driver.phone,
      locale: "en",
      from: null,
      template: { name: "driver_report_link" },
      parameters: { name: driver.firstName, brand: "Terhal", code: trip.code, link: link.url },
    });

    vi.mocked(sendWhatsAppTemplate).mockRejectedValueOnce(new Error("WhatsApp refused"));
    expect((await send()).status).toBe(503);
  });
});
