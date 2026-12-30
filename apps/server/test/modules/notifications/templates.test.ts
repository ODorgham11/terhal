import { notificationKinds } from "@terhal/contracts";
import { describe, expect, it } from "vitest";
import {
  formatPickup,
  renderCarMilestone,
  renderLicenseExpiring,
  renderNotification,
  type NoticeData,
} from "../../../src/modules/notifications/domain/templates";

const data: NoticeData = {
  tripId: "trip1",
  code: "TRH-ABC234",
  name: "Mona",
  client: "Mona Adel",
  pickupAt: "2026-12-01T08:30:00.000Z",
  pickup: { en: "Degla", ar: "دجلة" },
  dropoff: { en: "Smouha", ar: "سموحة" },
  price: "1500.00",
  reason: "NO_VEHICLE",
  note: null,
  assignment: {
    driverName: "Ahmed",
    driverPhone: "+201220000001",
    vehicle: { make: "Toyota", model: "Corolla", color: "White", plate: "ABC 123" },
    partner: false,
  },
  link: "https://local.terhal.co:3000/trips/trip1",
};

describe("notification templates (N5)", () => {
  it("write every kind in both languages", () => {
    for (const kind of notificationKinds) {
      if (kind === "CAR_MILESTONE" || kind === "LICENSE_EXPIRING") continue;
      const en = renderNotification(kind, "en", data);
      const ar = renderNotification(kind, "ar", data);
      expect(`${en.title}\n${en.body}`).toContain("TRH-ABC234");
      expect(ar.title.length).toBeGreaterThan(0);
      expect(ar.title).not.toBe(en.title);
      expect(ar.body).toMatch(/[؀-ۿ]/);
      expect(en.body).not.toMatch(/[؀-ۿ]/);
    }
  });

  it("render Arabic right to left, with Arabic place names and the code kept left to right", () => {
    const { title, body, html } = renderNotification("TRIP_CONFIRMED", "ar", data);
    expect(title).toBe("تم تأكيد رحلتك TRH-ABC234");
    expect(body).toContain("من دجلة إلى سموحة");
    expect(body).toContain("السائق: Ahmed، +201220000001");
    expect(body).toContain("رقم اللوحة ABC 123");
    expect(html).toContain('<html lang="ar" dir="rtl">');
    expect(html).toContain('<bdi dir="ltr">TRH-ABC234</bdi>');
  });

  it("render English left to right, in Cairo time", () => {
    const { body, html } = renderNotification("TRIP_CONFIRMED", "en", data);
    expect(body).toContain("from Degla to Smouha on Tuesday, 1 December 2026");
    // 08:30 UTC is 10:30 in Cairo.
    expect(body).toMatch(/10:30/);
    expect(body).toContain("Car: Toyota Corolla, White, plate ABC 123");
    expect(html).toContain('<html lang="en" dir="ltr">');
  });

  it("give a moved pickup's new and previous times, in both languages", () => {
    const moved = { ...data, previousPickupAt: "2026-11-30T16:00:00.000Z" };
    const en = renderNotification("PICKUP_CHANGED", "en", moved).body;
    expect(en).toContain("New time: Tuesday, 1 December 2026 at 10:30.");
    expect(en).toContain("Previous time: Monday, 30 November 2026 at 18:00.");
    const ar = renderNotification("PICKUP_CHANGED", "ar", moved).body;
    expect(ar).toContain(`الموعد الجديد: ${formatPickup(moved.pickupAt, "ar")}.`);
    expect(ar).toContain(`الموعد السابق: ${formatPickup(moved.previousPickupAt, "ar")}.`);
  });

  it("write times and prices in Arabic with the digits the site shows", () => {
    expect(formatPickup(data.pickupAt, "ar")).toMatch(/10:30/);
    const received = renderNotification("BOOKING_RECEIVED", "ar", { ...data, price: "1850.00" });
    expect(received.body).toContain("السعر: 1,850 جنيه.");
    expect(received.body).not.toMatch(/[٠-٩]/);
    expect(renderNotification("BOOKING_RECEIVED", "ar", { ...data, price: null }).body).toContain(
      "سنرسل لك السعر قريبًا",
    );
  });

  it("give a cancellation's reason, and a partner instead of a driver when none is recorded", () => {
    expect(renderNotification("TRIP_CANCELLED", "en", data).body).toContain(
      "Reason: no vehicle was available.",
    );
    expect(renderNotification("TRIP_CANCELLED", "ar", data).body).toContain(
      "السبب: لم تتوفر سيارة.",
    );
    const partner = {
      ...data,
      assignment: { driverName: null, driverPhone: null, vehicle: null, partner: true },
    };
    expect(renderNotification("DRIVER_ASSIGNED", "en", partner).body).toContain(
      "operated by one of our partners",
    );
  });

  it("escape what people typed into the HTML", () => {
    const { html } = renderNotification("CANCELLED_BY_BOOKER", "en", {
      ...data,
      note: "<script>alert(1)</script>",
    });
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
  });

  it("say a car passed its mark, with its stretch's figures, in both languages", () => {
    const car = {
      vehicleId: "car1",
      car: "Toyota Corolla",
      plate: "ABC 123",
      milestone: 50_000,
      fromMileage: 47_300,
      trips: 12,
      revenue: "18400.00",
      costs: "5210.50",
    };
    const en = renderCarMilestone("en", car);
    expect(en.title).toBe("Toyota Corolla (ABC 123) passed 50,000 km");
    expect(en.body).toContain("47,300–50,000 km");
    expect(en.body).toContain("12 trips");
    const ar = renderCarMilestone("ar", car);
    expect(ar.title).toContain("ABC 123");
    expect(ar.title).not.toBe(en.title);
  });

  it("name the driver and the date of a licence about to expire, or expired", () => {
    const licence = {
      driverId: "d1",
      driver: "Ahmed Ali",
      expiresAt: "2027-01-08",
      expired: false,
    };
    const en = renderLicenseExpiring("en", licence);
    expect(en.title).toBe("Ahmed Ali's licence is about to expire");
    expect(en.body).toContain("8 January 2027");
    expect(renderLicenseExpiring("en", { ...licence, expired: true }).title).toContain("expired");
    expect(renderLicenseExpiring("ar", licence).title).toContain("رخصة Ahmed Ali");
  });
});
