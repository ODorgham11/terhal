import type { SiteTrip } from "@terhal/contracts";

// An .ics file for a trip, so the customer can add the pickup to their calendar. The event runs an hour from pickup:
// the drop-off time isn't known.
const stamp = (date: Date) =>
  date
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}/, "");
const escape = (text: string) =>
  text.replace(/[\\,;]/g, (match) => `\\${match}`).replace(/\n/g, "\\n");

export function downloadCalendar(trip: SiteTrip, title: string, place: string) {
  const start = new Date(trip.pickupDate);
  const end = new Date(start.getTime() + 60 * 60 * 1000);
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Terhal//Trips//EN",
    "BEGIN:VEVENT",
    `UID:${trip.id}@terhal.co`,
    `DTSTAMP:${stamp(new Date())}`,
    `DTSTART:${stamp(start)}`,
    `DTEND:${stamp(end)}`,
    `SUMMARY:${escape(title)}`,
    `LOCATION:${escape(place)}`,
    `DESCRIPTION:${escape(trip.code)}`,
    "END:VEVENT",
    "END:VCALENDAR",
  ];
  const url = URL.createObjectURL(new Blob([lines.join("\r\n")], { type: "text/calendar" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `${trip.code}.ics`;
  link.click();
  URL.revokeObjectURL(url);
}
