// Fills a local database with about a year of sample trips, so the analytics page, the trip lists and the fleet pages
// have something to show. Run with `pnpm --filter @terhal/server db:seed:reference`, after `db:seed:governorates` and once a
// staff member and a trip class exist (the trips are booked by the first staff member).
//
// Local development only: it refuses unless APP_ENV is development and DATABASE_URL points at this machine, and it
// runs once (the "Delta Cars" office marks a seeded database). The names, phones and plates look real but are made up;
// the customers' emails are on example.com, which can't receive mail, and the
// customers can't sign in. The figures are the same on every run (a seeded random sequence), dated around today.
import { randomBytes } from "node:crypto";
import type { Prisma } from "../generated/prisma/client";
import type { SubmitRunReport } from "@terhal/contracts";
import { newReportLink } from "../src/modules/trips/application/report-link";
import { joinRun, putRunReport } from "../src/modules/trips/application/runs";
import { prisma } from "../src/platform/db/prisma";

type Car = "SEDAN" | "SUV" | "MINIVAN" | "VAN";
type Status = "PENDING" | "CONFIRMED" | "AWAITING_REPORT" | "COMPLETED" | "CANCELLED";

const OFFICE = "Delta Cars";
const DAY = 24 * 60 * 60 * 1000;

// mulberry32: a small seeded generator, so every run makes the same trips.
let state = 20261206;
const random = () => {
  state = (state + 0x6d2b79f5) | 0;
  let t = state;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const between = (min: number, max: number) => min + random() * (max - min);
const pick = <T>(items: readonly T[]) => items[Math.floor(random() * items.length)] as T;
const weighted = <T>(items: readonly (readonly [T, number])[]) => {
  let roll = random() * items.reduce((sum, [, weight]) => sum + weight, 0);
  for (const [item, weight] of items) {
    roll -= weight;
    if (roll <= 0) return item;
  }
  return items[items.length - 1]?.[0] as T;
};
const money = (value: number) => (Math.round(value / 10) * 10).toFixed(2);

// A point inside each governorate the trips use, for the pins.
const centres: Record<string, [number, number]> = {
  Cairo: [30.0444, 31.2357],
  Giza: [30.0131, 31.2089],
  Alexandria: [31.2001, 29.9187],
  Qalyubia: [30.1792, 31.2056],
  "Red Sea": [27.2579, 33.8116],
  "South Sinai": [27.9158, 34.33],
  Matrouh: [31.3543, 27.2373],
};

// Clients who book by phone, through staff.
const callers = [
  ["Mona Salah", "+201017493826"],
  ["Tarek Mansour", "+201128350974"],
  ["Rania Youssef", "+201203968415"],
  ["Sherif Gamal", "+201559207348"],
  ["Dina Farouk", "+201046172593"],
] as const;

// Routes from Cairo, with how often they're booked and what a sedan costs, in EGP.
const routes = [
  ["Cairo", "Cairo", 30, 350, 750],
  ["Cairo", "Giza", 22, 450, 900],
  ["Cairo", "Alexandria", 18, 2600, 3800],
  ["Cairo", "Qalyubia", 8, 600, 1100],
  ["Cairo", "Red Sea", 9, 5200, 7600],
  ["Cairo", "South Sinai", 7, 6000, 8800],
  ["Cairo", "Matrouh", 6, 5000, 7000],
] as const;

const carFactor: Record<Car, number> = { SEDAN: 1, SUV: 1.35, MINIVAN: 1.6, VAN: 2.1 };
const passengersFor: Record<Car, number> = { SEDAN: 4, SUV: 6, MINIVAN: 7, VAN: 14 };

const assertLocal = () => {
  if (process.env.APP_ENV !== "development") {
    throw new Error("The reference seed only runs in local development (APP_ENV=development).");
  }
  const url = process.env.DATABASE_URL ?? "";
  const host = (() => {
    try {
      return new URL(url).hostname;
    } catch {
      return "";
    }
  })();
  if (!["localhost", "127.0.0.1", "::1"].includes(host)) {
    throw new Error(
      "The reference seed only writes to a database on this machine (DATABASE_URL host localhost).",
    );
  }
};

const main = async () => {
  assertLocal();
  if (await prisma.office.findUnique({ where: { name: OFFICE } })) {
    console.log("This database already has the reference data. Skipping.");
    return;
  }

  const booker = await prisma.staff.findFirst({ orderBy: { createdAt: "asc" } });
  if (!booker)
    throw new Error(
      "Create a staff member first: the reference trips are booked by the first one.",
    );
  const classes = await prisma.tripClass.findMany({ where: { archivedAt: null } });
  if (classes.length === 0) throw new Error("Create a trip class first.");
  const places = await prisma.location.findMany({
    where: { locality: "GOVERNORATE", nameEn: { in: Object.keys(centres) }, deletedAt: null },
  });
  const placeByName = new Map(places.map((place) => [place.nameEn, place]));
  const missing = Object.keys(centres).filter((name) => !placeByName.has(name));
  if (missing.length > 0) {
    throw new Error(`Run db:seed:governorates first; missing: ${missing.join(", ")}.`);
  }

  // The fleet: four of the company's drivers and cars, and an office with one of each.
  const office = await prisma.office.create({
    data: {
      name: OFFICE,
      contact: "Hany Fawzy",
      phone: "+201227481935",
      address: "12 El Geish St, Tanta",
    },
  });
  const internal = await Promise.all(
    [
      [
        "Mahmoud",
        "Hassan",
        "+201098234517",
        "28104719",
        "SEDAN",
        "Toyota",
        "Corolla",
        "ر ق م 4521",
      ],
      ["Karim", "Adel", "+201153097624", "30217846", "SUV", "Hyundai", "Tucson", "س ط ب 7318"],
      ["Ahmed", "Samir", "+201274610385", "27593062", "MINIVAN", "Kia", "Carnival", "ن ه و 2096"],
      ["Youssef", "Nabil", "+201508362741", "31846205", "VAN", "Toyota", "HiAce", "ع ل د 5683"],
    ].map(async ([firstName, lastName, phone, licence, body, make, model, plate], index) => {
      const driver = await prisma.driver.create({
        data: {
          firstName: firstName ?? "",
          lastName: lastName ?? "",
          phone: phone ?? "",
          licenseNumber: licence ?? "",
          licenseExpiresAt: new Date(Date.now() + (index === 0 ? 20 : 400) * DAY),
        },
      });
      const vehicle = await prisma.vehicle.create({
        data: {
          make: make ?? "",
          model: model ?? "",
          year: 2021 + (index % 3),
          plateNumber: plate ?? "",
          color: pick(["White", "Black", "Silver"]),
          body: body as Car,
        },
      });
      return { driver, vehicle, body: body as Car };
    }),
  );
  const officeDriver = await prisma.driver.create({
    data: {
      firstName: "Sami",
      lastName: "Fouad",
      phone: "+201067935148",
      isExternal: true,
      officeId: office.id,
    },
  });
  const officeVehicle = await prisma.vehicle.create({
    data: {
      make: "Nissan",
      model: "Sunny",
      plateNumber: "ج م ق 8142",
      color: "White",
      body: "SEDAN",
      isExternal: true,
      officeId: office.id,
    },
  });

  // Customers who book on the site. A password hash of "!" matches no password, so none of them can sign in.
  const customers = await Promise.all(
    [
      ["Nour", "Ibrahim"],
      ["Omar", "Khaled"],
      ["Salma", "Mostafa"],
      ["Hana", "Tarek"],
    ].map(([firstName, lastName], index) =>
      prisma.customer.create({
        data: {
          firstName: firstName ?? "",
          lastName: lastName ?? "",
          phone: `+2011${["24859371", "60372948", "47195036", "82640517"][index] ?? ""}`,
          email: `${(firstName ?? "").toLowerCase()}.${(lastName ?? "").toLowerCase()}@example.com`,
          passwordHash: "!",
        },
      }),
    ),
  );

  // From the start of last year's November to two weeks ahead: busier lately, so this month and last month differ.
  const now = Date.now();
  const start = new Date("2025-11-01T00:00:00Z").getTime();
  const trips: Prisma.TripCreateManyInput[] = [];
  const reports: {
    code: string;
    pickupDate: Date;
    total: number;
    car: Car;
    office: boolean;
    intercity: boolean;
  }[] = [];
  for (let day = start; day < now + 14 * DAY; day += DAY) {
    const daysAgo = (now - day) / DAY;
    const perDay = daysAgo < 45 ? between(2, 5) : daysAgo < 120 ? between(1, 3) : between(0, 2);
    for (let i = 0; i < Math.round(perDay); i++) {
      const [fromName, toName, , low, high] = weighted(
        routes.map((route) => [route, route[2]] as const),
      );
      const [pickupName, dropoffName] = random() < 0.5 ? [fromName, toName] : [toName, fromName];
      const pickup = placeByName.get(pickupName);
      const dropoff = placeByName.get(dropoffName);
      if (!pickup || !dropoff) continue;
      const car = weighted<Car>([
        ["SEDAN", 55],
        ["SUV", 25],
        ["MINIVAN", 12],
        ["VAN", 8],
      ]);
      const tripClass = pick(classes);
      // Between 06:00 and 22:00 Cairo time (UTC+2).
      const pickupDate = new Date(day + Math.floor(between(4, 20)) * 60 * 60 * 1000);
      const past = pickupDate.getTime() < now;
      const status: Status = past
        ? now - pickupDate.getTime() < 2 * DAY && random() < 0.5
          ? "AWAITING_REPORT"
          : weighted<Status>([
              ["COMPLETED", 84],
              ["CANCELLED", 16],
            ])
        : weighted<Status>([
            ["CONFIRMED", 60],
            ["PENDING", 40],
          ]);
      const total = Number(money(between(low, high) * carFactor[car]));
      const handedOff = car === "SEDAN" && fromName !== toName && random() < 0.25;
      const own = internal.find((member) => member.body === car) ?? internal[0];
      const assigned = status !== "PENDING" && status !== "CANCELLED";
      const customer = random() < 0.4 ? pick(customers) : undefined;
      const caller = pick(callers);
      const [pickupLat, pickupLng] = centres[pickupName] ?? [30, 31];
      const [dropoffLat, dropoffLng] = centres[dropoffName] ?? [30, 31];
      const code = `TRH-${randomBytes(4).toString("hex").slice(0, 6).toUpperCase()}`;
      const paid = status === "COMPLETED" && random() < 0.88;

      trips.push({
        code,
        source: customer ? "CUSTOMER" : "STAFF",
        status,
        ...(customer ? { customerId: customer.id } : { staffId: booker.id }),
        classId: tripClass.id,
        classSnapshot: { nameEn: tripClass.nameEn, nameAr: tripClass.nameAr },
        clientName: customer ? `${customer.firstName} ${customer.lastName}` : caller[0],
        clientPhone: customer?.phone ?? caller[1],
        pickupDate,
        passengers: Math.max(1, Math.floor(between(1, passengersFor[car] + 1))),
        smallLuggage: 1,
        mediumLuggage: 1,
        largeLuggage: 1,
        car,
        totalPrice: total.toFixed(2),
        pickupId: pickup.id,
        pickupSnapshot: pickup.nameEn,
        pickupSnapshotAr: pickup.nameAr,
        pickupLatitude: pickupLat.toFixed(6),
        pickupLongitude: pickupLng.toFixed(6),
        dropoffId: dropoff.id,
        dropoffSnapshot: dropoff.nameEn,
        dropoffSnapshotAr: dropoff.nameAr,
        dropoffLatitude: dropoffLat.toFixed(6),
        dropoffLongitude: dropoffLng.toFixed(6),
        ...(assigned &&
          (handedOff
            ? { officeId: office.id, driverId: officeDriver.id, vehicleId: officeVehicle.id }
            : { driverId: own?.driver.id, vehicleId: own?.vehicle.id })),
        ...(paid && {
          paymentMethod: pick(["CASH_TO_DRIVER", "CASH_TO_DRIVER", "TRANSFER", "CARD"] as const),
          paidAt: pickupDate,
        }),
      });
      if (status === "COMPLETED") {
        reports.push({
          code,
          pickupDate,
          total,
          car,
          office: handedOff,
          intercity: fromName !== toName,
        });
      }
    }
  }

  await prisma.trip.createMany({ data: trips });
  const ids = new Map(
    (
      await prisma.trip.findMany({
        where: { code: { in: reports.map((report) => report.code) } },
        select: { id: true, code: true },
      })
    ).map((trip) => [trip.code, trip.id]),
  );

  // Each completed trip's report, with what it cost: fuel, tolls on intercity trips, the office's fee when handed off.
  for (const report of reports) {
    const tripId = ids.get(report.code);
    if (!tripId) continue;
    const hour = 60 * 60 * 1000;
    const length = report.intercity ? between(2.5, 7) : between(0.5, 1.5);
    const kilometres = Math.round(report.intercity ? between(180, 520) : between(15, 60));
    const expenses: {
      type: "FUEL" | "INTERCITY_TOLL" | "OFFICE_FEE" | "DRIVER_FEE";
      amount: string;
    }[] = [];
    if (report.office) {
      expenses.push({ type: "OFFICE_FEE", amount: money(report.total * between(0.55, 0.7)) });
    } else {
      expenses.push({ type: "FUEL", amount: money(kilometres * between(1.6, 2.4)) });
      expenses.push({ type: "DRIVER_FEE", amount: money(report.total * between(0.12, 0.18)) });
      if (report.intercity)
        expenses.push({ type: "INTERCITY_TOLL", amount: money(between(40, 160)) });
    }
    const pickupAt = new Date(report.pickupDate.getTime() + between(0, 0.3) * hour);
    const dropoffAt = new Date(pickupAt.getTime() + length * hour);
    const mileage = Math.round(between(20_000, 120_000));
    await prisma.tripReport.create({
      data: {
        tripId,
        startedAt: new Date(report.pickupDate.getTime() - 0.5 * hour),
        vehiclePickup: "Garage",
        startMileage: mileage,
        pickupAt,
        dropoffAt,
        vehicleDropoff: "Garage",
        endedAt: new Date(dropoffAt.getTime() + 0.5 * hour),
        endMileage: mileage + kilometres,
        expenses: { create: expenses },
      },
    });
  }

  // Runs (docs/decisions.md, Runs): a driver drops off in another city, picks up a passenger there and drives back, in
  // one outing with one car. Two done and reviewed, one ended and waiting for its report, one booked for tomorrow.
  const hour = 60 * 60 * 1000;
  const runTrip = (
    crew: (typeof internal)[number],
    from: string,
    to: string,
    pickupDate: Date,
    status: Status,
    client: readonly [string, string],
    price: number,
  ): Prisma.TripCreateManyInput => {
    const pickup = placeByName.get(from);
    const dropoff = placeByName.get(to);
    const [pickupLat, pickupLng] = centres[from] ?? [30, 31];
    const [dropoffLat, dropoffLng] = centres[to] ?? [30, 31];
    const tripClass = classes[0];
    if (!pickup || !dropoff || !tripClass) throw new Error("Missing a place or a class.");
    return {
      code: `TRH-${randomBytes(4).toString("hex").slice(0, 6).toUpperCase()}`,
      source: "STAFF",
      status,
      staffId: booker.id,
      classId: tripClass.id,
      classSnapshot: { nameEn: tripClass.nameEn, nameAr: tripClass.nameAr },
      clientName: client[0],
      clientPhone: client[1],
      pickupDate,
      passengers: 2,
      smallLuggage: 1,
      mediumLuggage: 1,
      largeLuggage: 1,
      car: crew.body,
      totalPrice: money(price * carFactor[crew.body]),
      pickupId: pickup.id,
      pickupSnapshot: pickup.nameEn,
      pickupSnapshotAr: pickup.nameAr,
      pickupLatitude: pickupLat.toFixed(6),
      pickupLongitude: pickupLng.toFixed(6),
      dropoffId: dropoff.id,
      dropoffSnapshot: dropoff.nameEn,
      dropoffSnapshotAr: dropoff.nameAr,
      dropoffLatitude: dropoffLat.toFixed(6),
      dropoffLongitude: dropoffLng.toFixed(6),
      driverId: crew.driver.id,
      vehicleId: crew.vehicle.id,
    };
  };
  // Pickups at a Cairo hour (UTC+2) `days` from today.
  const at = (days: number, cairoHour: number) => {
    const day = new Date(now + days * DAY);
    day.setUTCHours(cairoHour - 2, 0, 0, 0);
    return day;
  };
  const [mahmoud, karim, ahmed] = internal;
  if (!mahmoud || !karim || !ahmed) throw new Error("Missing the company's drivers.");
  const plans: {
    crew: (typeof internal)[number];
    trips: Prisma.TripCreateManyInput[];
    report: boolean;
    done: boolean;
  }[] = [
    {
      crew: mahmoud,
      trips: [
        runTrip(mahmoud, "Cairo", "Alexandria", at(-25, 8), "AWAITING_REPORT", callers[0], 3200),
        runTrip(mahmoud, "Alexandria", "Cairo", at(-25, 15), "AWAITING_REPORT", callers[1], 3100),
      ],
      report: true,
      done: true,
    },
    {
      crew: karim,
      trips: [
        runTrip(karim, "Cairo", "Red Sea", at(-11, 6), "AWAITING_REPORT", callers[2], 6400),
        runTrip(karim, "Red Sea", "South Sinai", at(-11, 14), "AWAITING_REPORT", callers[3], 2400),
        runTrip(karim, "South Sinai", "Cairo", at(-10, 5), "AWAITING_REPORT", callers[4], 7200),
      ],
      report: true,
      done: true,
    },
    {
      crew: ahmed,
      trips: [
        runTrip(ahmed, "Cairo", "Alexandria", at(-1, 7), "AWAITING_REPORT", callers[1], 3300),
        runTrip(ahmed, "Alexandria", "Cairo", at(-1, 14), "AWAITING_REPORT", callers[2], 3300),
      ],
      report: false,
      done: false,
    },
    {
      crew: mahmoud,
      trips: [
        runTrip(mahmoud, "Cairo", "Giza", at(1, 9), "CONFIRMED", callers[3], 700),
        runTrip(mahmoud, "Giza", "Alexandria", at(1, 11), "CONFIRMED", callers[4], 3000),
        runTrip(mahmoud, "Alexandria", "Cairo", at(1, 17), "CONFIRMED", callers[0], 3200),
      ],
      report: false,
      done: false,
    },
  ];
  await prisma.trip.createMany({ data: plans.flatMap((plan) => plan.trips) });
  for (const plan of plans) {
    const rows = await prisma.trip.findMany({
      where: { code: { in: plan.trips.map((trip) => trip.code) } },
      orderBy: { pickupDate: "asc" },
    });
    const [first, ...rest] = rows;
    if (!first) continue;
    // The driver puts them together from the link.
    for (const other of rest) {
      await prisma.$transaction((tx) =>
        joinRun(tx, first.id, other.id, { driverId: plan.crew.driver.id }),
      );
    }
    if (!plan.report) continue;
    // The outing, leg by leg: the car taken half an hour before the first pickup, each drop-off a few hours on, the
    // next pickup after it, the car back an hour after the last.
    let mileage = Math.round(between(30_000, 90_000));
    const startMileage = mileage;
    const legs = rows.map((trip) => {
      const intercity = trip.pickupSnapshot !== trip.dropoffSnapshot;
      const pickupAt = new Date(trip.pickupDate.getTime() + between(0, 0.25) * hour);
      const dropoffAt = new Date(pickupAt.getTime() + (intercity ? between(2.5, 5) : 1) * hour);
      mileage += Math.round(intercity ? between(200, 480) : between(15, 40));
      return {
        code: trip.code,
        pickupAt: pickupAt.toISOString(),
        dropoffAt: dropoffAt.toISOString(),
        dropoffMileage: mileage,
        cashCollected: "0",
        stops: [],
        expenses: [{ type: "DRIVER_FEE" as const, amount: money(Number(trip.totalPrice) * 0.15) }],
      };
    });
    const lastDropoff = new Date(legs.at(-1)?.dropoffAt ?? first.pickupDate);
    const endMileage = mileage + Math.round(between(5, 25));
    const report: SubmitRunReport = {
      startedAt: new Date(first.pickupDate.getTime() - 0.5 * hour).toISOString(),
      vehiclePickup: "Garage",
      startMileage,
      trips: legs,
      sharedExpenses: [
        {
          type: "FUEL",
          amount: money((endMileage - startMileage) * between(1.8, 2.3)),
          notes: "Fuel for the outing",
        },
        { type: "INTERCITY_TOLL", amount: money(between(80, 220)) },
      ],
      vehicleDropoff: "Garage",
      endedAt: new Date(lastDropoff.getTime() + hour).toISOString(),
      endMileage,
    };
    await putRunReport(first.id, booker.id, report);
    // Reviewed and closed, like the other seeded completed trips (no ledger entries).
    if (plan.done) {
      await prisma.trip.updateMany({
        where: { id: { in: rows.map((trip) => trip.id) } },
        data: { status: "COMPLETED" },
      });
    }
  }

  // The report link a trip gets when its driver is assigned (onDriverChanged), which writing trips straight in skips.
  const live = await prisma.trip.findMany({
    where: {
      driverId: { not: null },
      status: { in: ["PENDING", "CONFIRMED", "IN_PROGRESS", "AWAITING_REPORT"] },
    },
    select: { id: true, pickupDate: true, driverId: true },
  });
  for (const trip of live) {
    if (!trip.driverId) continue;
    await prisma.trip.update({
      where: { id: trip.id },
      data: newReportLink(trip, trip.driverId),
    });
  }
  const counts = trips.reduce<Record<string, number>>((all, trip) => {
    all[trip.status ?? ""] = (all[trip.status ?? ""] ?? 0) + 1;
    return all;
  }, {});
  console.log(
    `Added ${String(trips.length)} reference trips (${Object.entries(counts)
      .map(([status, count]) => `${String(count)} ${status.toLowerCase()}`)
      .join(
        ", ",
      )}), ${String(reports.length)} reports, ${String(plans.length)} runs, 5 drivers, 5 vehicles, an office and 4 customers.`,
  );
};

main()
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  // Exit once done: the app modules it imports open Redis connections that would keep the process waiting.
  .finally(async () => {
    await prisma.$disconnect();
    process.exit();
  });
