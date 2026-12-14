import {
  BULK_PRICING_LIMIT,
  carBodies,
  roundTripProblem,
  type CarBody,
  type PricingEntry,
} from "@terhal/contracts";

// Splits CSV text into rows of cells: quoted cells may hold commas, newlines and doubled quotes.
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') {
        cell += '"';
        index++;
      } else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"') quoted = true;
    else if (char === ",") {
      row.push(cell);
      cell = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[index + 1] === "\n") index++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += char;
  }
  if (cell !== "" || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((cells) => cells.some((value) => value.trim() !== ""));
}

export type ImportPlan = {
  entries: PricingEntry[];
  // 1-based line numbers of rows that can't be sent.
  skipped: number[];
  missingColumns: string[];
};

const REQUIRED = ["fromId", "toId", "classId", "car", "price"] as const;

const PRICE = /^\d{1,7}(\.\d{1,2})?$/;

// The price list export's id, car and price columns, as the bulk upload takes them. Other columns are ignored, so an
// edited export can be sent back as it is. roundTripPrice is optional: an empty cell removes a route's round trip, and
// a file without the column (made before it existed) leaves every round trip as it is.
export function planImport(text: string): ImportPlan {
  const [header = [], ...lines] = parseCsv(text.replace(/^﻿/, ""));
  const columns = header.map((name) => name.trim());
  const missingColumns = REQUIRED.filter((name) => !columns.includes(name));
  if (missingColumns.length > 0) return { entries: [], skipped: [], missingColumns };

  const at = (cells: string[], name: string) => (cells[columns.indexOf(name)] ?? "").trim();
  const hasRoundTrip = columns.includes("roundTripPrice");
  const entries: PricingEntry[] = [];
  const skipped: number[] = [];
  lines.forEach((cells, index) => {
    const car = at(cells, "car").toUpperCase();
    const price = at(cells, "price").replace(/,/g, "");
    const roundTrip = at(cells, "roundTripPrice").replace(/,/g, "");
    const entry = {
      fromId: at(cells, "fromId"),
      toId: at(cells, "toId"),
      classId: at(cells, "classId"),
      car,
      price,
    };
    if (
      !entry.fromId ||
      !entry.toId ||
      !entry.classId ||
      !(carBodies as readonly string[]).includes(car) ||
      !PRICE.test(price) ||
      Number(price) <= 0 ||
      (roundTrip !== "" && (!PRICE.test(roundTrip) || roundTripProblem(price, roundTrip)))
    ) {
      skipped.push(index + 2);
      return;
    }
    entries.push({
      ...entry,
      car: car as CarBody,
      price: Number(price).toFixed(2),
      ...(hasRoundTrip && {
        roundTripPrice: roundTrip === "" ? null : Number(roundTrip).toFixed(2),
      }),
    });
  });
  return { entries, skipped, missingColumns };
}

type Route = { fromId: string; toId: string; classId: string; car: string };

// Uploads of at most 500 rows, with a route and the same route the other way always in the same one: they may be
// linked, and the server checks a linked pair's two prices together. Split across uploads, the second would undo the
// first's change.
export const chunks = <T extends Route>(items: T[], size = BULK_PRICING_LIMIT) => {
  const pairs = new Map<string, T[]>();
  for (const item of items) {
    const ends = [item.fromId, item.toId].sort().join(">");
    const key = `${ends}:${item.classId}:${item.car}`;
    pairs.set(key, [...(pairs.get(key) ?? []), item]);
  }
  const result: T[][] = [];
  let current: T[] = [];
  for (const pair of pairs.values()) {
    if (current.length + pair.length > size) {
      result.push(current);
      current = [];
    }
    current.push(...pair);
  }
  if (current.length > 0) result.push(current);
  return result;
};
