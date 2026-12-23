import { beforeEach, describe, expect, it, vi } from "vitest";
import { env } from "../../../src/platform/config/env";
import { prisma } from "../../../src/platform/db/prisma";
import { sendWhatsAppCode, sendWhatsAppTemplate } from "../../../src/platform/whatsapp/whatsapp";
import { resetDatabase } from "../../support/database";
import { lastCodeTo } from "../../support/emails";
import { SITE_ORIGIN, createAgent } from "../../support/http";
import { resetRedis } from "../../support/redis";
import {
  act,
  book,
  bookedTrip,
  booking,
  emailGuest,
  json,
  signedInCustomer,
  tripWorld,
  tripsStaff,
  verifiedGuest,
  type Agent,
  type TripBody,
  type TripWorld,
} from "../../support/trips";
import { lastWhatsAppCodeTo } from "../../support/whatsapp";

// Who a guest is: the contact their code went to, and nothing else. Someone who types another guest's phone or email
// must never see their trips, act on them or use up their limits.

vi.mock("../../../src/platform/email/email", () => ({ sendEmail: vi.fn() }));
vi.mock("../../../src/platform/whatsapp/whatsapp", () => ({
  sendWhatsAppTemplate: vi.fn(() => Promise.resolve("wamid.1")),
  sendWhatsAppCode: vi.fn(() => Promise.resolve()),
}));

const PHONE = "+201112345601";
const OTHER_PHONE = "+201112345602";

let world: TripWorld;

beforeEach(async () => {
  vi.clearAllMocks();
  env.GUEST_CODES = "EMAIL";
  await Promise.all([resetDatabase(), resetRedis()]);
  world = await tripWorld();
});

const start = async (contact: { email: string; phone: string }) => {
  const agent = createAgent(SITE_ORIGIN);
  const response = await agent.request("/v1/site/guest", {
    method: "POST",
    json: { firstName: "Karim", lastName: "Fathy", ...contact },
  });
  expect(response.status).toBe(201);
  return agent;
};

const verify = async (agent: Agent, code: string) => {
  const response = await agent.request("/v1/site/guest/verify", { method: "POST", json: { code } });
  expect(response.status).toBe(200);
};

// A guest as the site makes one: they type both contacts and enter the code emailed to them.
const guestByEmail = async (email: string, phone: string) => {
  const agent = await start({ email, phone });
  await verify(agent, lastCodeTo(email.toLowerCase()));
  return agent;
};

const tripIds = async (agent: Agent) => {
  const response = await agent.request("/v1/site/trips");
  expect(response.status).toBe(200);
  return (await json<{ data: TripBody[] }>(response)).data.map((trip) => trip.id);
};

// Everything a guest can do to a trip, each with the status it answered.
const tryEverything = async (agent: Agent, id: string) => {
  const post = (action: string, body: unknown) =>
    agent.request(`/v1/site/trips/${id}/${action}`, { method: "POST", json: body });
  const responses = [
    await agent.request(`/v1/site/trips/${id}`),
    await post("cancel", {}),
    await post("price/accept", { expectedPrice: "1800.00" }),
    await post("price/decline", {}),
  ];
  return responses.map((response) => response.status);
};

// A trip whose price waits for its guest's answer, so accepting and declining would work for its owner.
const tripWithPrice = async (agent: Agent) => {
  const { trip } = await bookedTrip(agent, world, {
    classId: world.vip.id,
    expectedPrice: undefined,
  });
  const { agent: staff } = await tripsStaff();
  expect((await act(staff, trip.id, "price", { totalPrice: "1800" })).status).toBe(200);
  return trip.id;
};

describe("a guest confirmed by email", () => {
  it("books, sees and cancels their trip, with nothing sent on WhatsApp", async () => {
    const agent = await guestByEmail("karim@example.com", PHONE);
    const { trip } = await bookedTrip(agent, world);
    expect(trip).toMatchObject({ clientPhone: PHONE, status: "PENDING" });
    expect(await tripIds(agent)).toEqual([trip.id]);

    const cancelled = await agent.request(`/v1/site/trips/${trip.id}/cancel`, {
      method: "POST",
      json: {},
    });
    expect(cancelled.status).toBe(200);
    expect(vi.mocked(sendWhatsAppCode)).not.toHaveBeenCalled();
    expect(vi.mocked(sendWhatsAppTemplate)).not.toHaveBeenCalled();
    expect(
      await prisma.notificationDelivery.count({ where: { channel: "WHATSAPP", recipient: PHONE } }),
    ).toBe(0);
  });

  it("can't see or act on the trips of someone whose phone they typed", async () => {
    const owner = await guestByEmail("owner@example.com", PHONE);
    const id = await tripWithPrice(owner);

    const other = await guestByEmail("other@example.com", PHONE);
    expect(await tripIds(other)).toEqual([]);
    expect(await tryEverything(other, id)).toEqual([404, 404, 404, 404]);

    // Untouched, and still its owner's.
    expect(await prisma.trip.findUniqueOrThrow({ where: { id } })).toMatchObject({
      status: "PENDING",
      priceState: "PROPOSED",
    });
    expect(await tripIds(owner)).toEqual([id]);
  });

  it("gets nothing for typing both of someone's contacts, until the code is entered", async () => {
    const owner = await guestByEmail("owner@example.com", PHONE);
    const id = await tripWithPrice(owner);

    const other = await start({ email: "owner@example.com", phone: PHONE });
    expect((await other.request("/v1/site/trips")).status).toBe(403);
    expect(await tryEverything(other, id)).toEqual([403, 403, 403, 403]);
    expect(await tripIds(owner)).toEqual([id]);
  });

  it("sees their trips from another device with the same email, however it's typed and whatever the phone", async () => {
    const first = await guestByEmail("karim@example.com", PHONE);
    const { trip } = await bookedTrip(first, world);
    const later = await guestByEmail("Karim@Example.COM", OTHER_PHONE);
    expect(await tripIds(later)).toEqual([trip.id]);
    expect((await later.request(`/v1/site/trips/${trip.id}`)).status).toBe(200);
  });

  it("shares nothing with a guest confirmed on WhatsApp, even with the same phone and email", async () => {
    const contact = { email: "karim@example.com", phone: PHONE };
    const byEmail = await guestByEmail(contact.email, contact.phone);
    const emailTrip = await tripWithPrice(byEmail);

    env.GUEST_CODES = "WHATSAPP";
    const onWhatsApp = await start(contact);
    await verify(onWhatsApp, lastWhatsAppCodeTo(PHONE));
    const { trip: whatsAppTrip } = await bookedTrip(onWhatsApp, world);

    // The setting has changed since, and the first guest is still who they were.
    expect(await tripIds(byEmail)).toEqual([emailTrip]);
    expect(await tripIds(onWhatsApp)).toEqual([whatsAppTrip.id]);
    expect(await tryEverything(onWhatsApp, emailTrip)).toEqual([404, 404, 404, 404]);
    expect((await byEmail.request(`/v1/site/trips/${whatsAppTrip.id}`)).status).toBe(404);
  });

  it("is held to their own pending limit, not that of someone whose phone they typed", async () => {
    const { agent: owner } = await emailGuest("owner@example.com", PHONE);
    for (let i = 0; i < 3; i++) await bookedTrip(owner, world);

    const { agent: other } = await emailGuest("other@example.com", PHONE);
    expect((await book(other, booking(world))).status).toBe(201);
    const { agent: whatsApp } = await verifiedGuest(PHONE);
    expect((await book(whatsApp, booking(world))).status).toBe(201);

    // The same email from another device is the same guest.
    const { agent: again } = await emailGuest("owner@example.com", OTHER_PHONE);
    const refused = await book(again, booking(world));
    expect(refused.status).toBe(409);
    expect(await json(refused)).toMatchObject({ code: "PENDING_TRIP_LIMIT" });
  });

  it("holds that limit when bookings arrive at once from two devices", async () => {
    const [one, two] = [
      await emailGuest("karim@example.com", PHONE),
      await emailGuest("karim@example.com", OTHER_PHONE),
    ];
    const responses = await Promise.all(
      [one, two, one, two, one].map(({ agent }) => book(agent, booking(world))),
    );
    expect(responses.filter((response) => response.status === 201)).toHaveLength(3);
    expect(await prisma.trip.count({ where: { status: "PENDING" } })).toBe(3);
  });
});

describe("the dashboard", () => {
  it("says when a guest's phone isn't verified", async () => {
    const { agent: staff } = await tripsStaff();
    const flagOf = async (agent: Agent) => {
      const { trip } = await bookedTrip(agent, world);
      const detail = await json(await staff.request(`/v1/staff/trips/${trip.id}`));
      return detail.phoneUnverified;
    };
    expect(await flagOf((await emailGuest()).agent)).toBe(true);
    expect(await flagOf((await verifiedGuest()).agent)).toBe(false);
    expect(await flagOf((await signedInCustomer()).agent)).toBe(false);
  });
});
