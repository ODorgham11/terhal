import { toLatinDigits } from "@/lib/digits";

export const locationsKey = ["staff", "locations"] as const;

// A coordinate or a radius typed in the form: Arabic digits accepted, blank or junk is null.
export const parseNumber = (value: string) => {
  const text = toLatinDigits(value).trim();
  if (text === "" || !/^-?\d+(\.\d+)?$/.test(text)) return null;
  return Number(text);
};

// The form takes the radius in kilometres; the API keeps meters.
export const toMeters = (km: number) => Math.round(km * 1000);
export const toKm = (meters: number) => String(Math.round(meters / 100) / 10);

// A pair pasted into either coordinate field, as Google Maps copies it ("30.0444, 31.2357"): split into both.
export const parsePair = (value: string) => {
  const match = /^\s*(-?\d+(?:\.\d+)?)\s*[,،]\s*(-?\d+(?:\.\d+)?)\s*$/.exec(toLatinDigits(value));
  return match ? { latitude: match[1]!, longitude: match[2]! } : null;
};

// Opens the spot in Google Maps in a new tab: a plain link, no key or account needed.
export const mapLink = (latitude: number, longitude: number) =>
  `https://www.google.com/maps/search/?api=1&query=${String(latitude)},${String(longitude)}`;
