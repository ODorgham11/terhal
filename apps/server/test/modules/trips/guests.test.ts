import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { env } from "../../../src/platform/config/env";
import { generateToken, hashToken } from "../../../src/platform/crypto/tokens";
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

describe("a guest in a browser where a customer was signed in", () => {
  // The customer's cookies as this browser keeps them, next to a guest session confirmed since.
  const sharedBrowser = async () => {
    const { customer, agent } = await signedInCustomer();
    const guest = await emailGuest("karim@example.com", PHONE);
    agent.jar.set("guest_session", guest.agent.jar.get("guest_session") ?? "");
    return { customer, agent, guest };
  };

  const endSessions = (customerId: string) =>
    prisma.customerSession.updateMany({ where: { customerId }, data: { revokedAt: new Date() } });

  const later = (minutes: number) => {
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + minutes * 60_000 });
  };

  afterEach(() => {
    vi.useRealTimers();
  });

  it("books as the guest once the customer's session was ended elsewhere", async () => {
    const { customer, agent, guest } = await sharedBrowser();
    await endSessions(customer.id);

    const { trip } = await bookedTrip(agent, world);
    expect(await prisma.trip.findUniqueOrThrow({ where: { id: trip.id } })).toMatchObject({
      customerId: null,
      guestSessionId: guest.session.id,
    });
    expect(await tripIds(agent)).toEqual([trip.id]);
  });

  it("does so when the customer's access token has expired as well", async () => {
    const { customer, agent } = await sharedBrowser();
    await endSessions(customer.id);
    later(20);

    expect((await agent.request("/v1/site/trips")).status).toBe(200);
  });

  it("books as the guest after confirming a code, even while the customer's session lives on", async () => {
    // The browser lost its refresh token, so it can't renew an access token whose session is still live.
    const { agent } = await signedInCustomer();
    agent.jar.set("customer_refresh", "lost");
    later(20);
    const started = await agent.request("/v1/site/guest", {
      method: "POST",
      json: { firstName: "Karim", lastName: "Fathy", email: "karim@example.com", phone: PHONE },
    });
    expect(started.status).toBe(201);
    await verify(agent, lastCodeTo("karim@example.com"));

    expect(agent.jar.has("customer_access")).toBe(false);
    expect((await agent.request("/v1/site/trips")).status).toBe(200);
  });

  it("stays the customer while their session is live, and is told to refresh an expired token", async () => {
    const { customer, agent } = await sharedBrowser();
    const { trip } = await bookedTrip(agent, world);
    expect(await prisma.trip.findUniqueOrThrow({ where: { id: trip.id } })).toMatchObject({
      customerId: customer.id,
      guestSessionId: null,
    });

    later(20);
    const expired = await agent.request("/v1/site/trips");
    expect(expired.status).toBe(401);
    expect(await expired.json()).toMatchObject({ code: "ACCESS_TOKEN_EXPIRED" });
  });

  it("is still signed out when there's no guest session", async () => {
    const { customer, agent } = await signedInCustomer();
    await endSessions(customer.id);
    expect((await agent.request("/v1/site/trips")).status).toBe(401);
  });
});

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

describe("what a guest can't choose or borrow", () => {
  it("is confirmed by the environment's channel and their code, whatever the request claims", async () => {
    const agent = createAgent(SITE_ORIGIN);
    const response = await agent.request("/v1/site/guest", {
      method: "POST",
      json: {
        firstName: "Karim",
        lastName: "Fathy",
        phone: PHONE,
        email: "karim@example.com",
        verifyBy: "WHATSAPP",
        verified: true,
        verifiedAt: new Date().toISOString(),
      },
    });
    expect(response.status).toBe(201);
    expect(await json(response)).toMatchObject({ verifyBy: "EMAIL", verified: false });
    expect(vi.mocked(sendWhatsAppCode)).not.toHaveBeenCalled();
    expect((await agent.request("/v1/site/trips")).status).toBe(403);
  });

  // The column's default: what every session from before it, and any the old version adds during a deploy, gets.
  it("leaves a session stored without a channel as its phone's guest", async () => {
    const token = generateToken();
    await prisma.guestSession.create({
      data: {
        firstName: "Karim",
        lastName: "Fathy",
        phone: PHONE,
        email: "karim@example.com",
        tokenHash: hashToken(token),
        verifiedAt: new Date(),
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      },
    });
    const old = createAgent(SITE_ORIGIN);
    old.jar.set("guest_session", token);
    const { trip } = await bookedTrip(old, world);

    expect(await tripIds((await verifiedGuest(PHONE)).agent)).toEqual([trip.id]);
    expect(await tripIds((await emailGuest("karim@example.com", PHONE)).agent)).toEqual([]);
  });

  it("gets no trip for being the passenger on it", async () => {
    const owner = await guestByEmail("owner@example.com", PHONE);
    const { trip } = await bookedTrip(owner, world, {
      clientName: "Nada Samir",
      clientPhone: OTHER_PHONE,
    });
    const { agent: passenger } = await verifiedGuest(OTHER_PHONE);
    expect(await tripIds(passenger)).toEqual([]);
    expect(await tryEverything(passenger, trip.id)).toEqual([404, 404, 404, 404]);
  });

  it("doesn't get someone's booking back by repeating its Idempotency-Key", async () => {
    const key = randomUUID();
    const owner = await guestByEmail("owner@example.com", PHONE);
    const first = await book(owner, booking(world), key);
    expect(first.status).toBe(201);

    const other = await guestByEmail("other@example.com", PHONE);
    const second = await book(other, booking(world), key);
    expect(second.status).toBe(201);
    const { trip } = await json<{ trip: TripBody }>(second);
    expect(trip.id).not.toBe((await json<{ trip: TripBody }>(first)).trip.id);
    expect(await tripIds(other)).toEqual([trip.id]);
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
