"use client";

import { useCallback, useEffect, useSyncExternalStore } from "react";
import type { CarBody, ContactChannel, TripPin } from "@terhal/contracts";

// A trip end as the customer picked it: a district or an area from the location list (its centre is the pin), or where
// they are now (their own pin, named after the place that covers it), or anywhere in a flexible governorate (its pin
// names it, `locationId`).
export type PlaceChoice = {
  id: string;
  nameEn: string;
  nameAr: string;
  // The governorate or district it sits in, to tell two places of the same name apart.
  parentEn: string | null;
  parentAr: string | null;
  pin: TripPin;
};

// Everything the booking wizard has asked so far. Held in memory only, never in storage or the address bar: the home
// page's booking box hands its answers over, a detour to sign in from the account step keeps them, and anything else
// that leaves the wizard (or reloads the page) forgets them.
export type BookingDraft = {
  pickup: PlaceChoice | null;
  dropoff: PlaceChoice | null;
  // Cairo wall-clock date and time: "2026-12-12" and "14:30".
  date: string | null;
  time: string | null;
  passengers: number;
  largeLuggage: number;
  mediumLuggage: number;
  smallLuggage: number;
  // null until asked; false for one way.
  withReturn: boolean | null;
  returnDate: string | null;
  returnTime: string | null;
  classId: string | null;
  car: CarBody | null;
  // Who the driver asks for: the booker, or someone else with their own name and phone.
  rider: "me" | "someone" | null;
  clientName: string;
  clientPhone: string;
  notes: string;
  // The ends the notes were last given for (addressedEnds): text from before one of them became a whole governorate, or
  // another one, may say nothing about the address there.
  notesFor: string[];
  // Booking without an account: the guest's own details, sent to start a guest session.
  bookAs: "guest" | null;
  guestFirstName: string;
  guestLastName: string;
  guestPhone: string;
  guestEmail: string;
  // Where the guest's code went, once sent: the contact it confirms.
  guestCodeSentTo: { via: ContactChannel; to: string } | null;
  // Made once per booking attempt and sent with every retry of it, so a retry never books twice.
  idempotencyKey: string;
};

// The ends that are a whole governorate, each once. The driver can't be sent to those by name alone, so the notes have to
// hold the exact address (the API refuses the booking without it).
export const wholeGovernorates = ({ pickup, dropoff }: Pick<BookingDraft, "pickup" | "dropoff">) =>
  [pickup, dropoff].filter((place): place is PlaceChoice => place?.pin.locationId !== undefined);

// Which end each of those is, and which governorate: "pickup:<id>".
export const addressedEnds = ({ pickup, dropoff }: Pick<BookingDraft, "pickup" | "dropoff">) =>
  Object.entries({ pickup, dropoff }).flatMap(([end, place]) =>
    place?.pin.locationId === undefined ? [] : [`${end}:${place.pin.locationId}`],
  );

const fresh = (): BookingDraft => ({
  pickup: null,
  dropoff: null,
  date: null,
  time: null,
  passengers: 1,
  largeLuggage: 0,
  mediumLuggage: 0,
  smallLuggage: 0,
  withReturn: null,
  returnDate: null,
  returnTime: null,
  classId: null,
  car: null,
  rider: null,
  clientName: "",
  clientPhone: "",
  notes: "",
  notesFor: [],
  bookAs: null,
  guestFirstName: "",
  guestLastName: "",
  guestPhone: "",
  guestEmail: "",
  guestCodeSentTo: null,
  idempotencyKey: crypto.randomUUID(),
});

let current: BookingDraft | null = null;
const listeners = new Set<() => void>();

const read = (): BookingDraft => (current ??= fresh());

const write = (next: BookingDraft) => {
  current = next;
  listeners.forEach((listener) => listener());
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

// The server renders no draft: the wizard is a client page that reads it after hydrating.
const serverDraft = fresh();

export function useBookingDraft() {
  const draft = useSyncExternalStore(subscribe, read, () => serverDraft);
  const update = useCallback((change: Partial<BookingDraft>) => {
    write({ ...read(), ...change });
  }, []);
  return [draft, update] as const;
}

// Forgets the draft once it's booked (or abandoned), with a new key for the next booking.
export const clearBookingDraft = () => write(fresh());

export const updateBookingDraft = (change: Partial<BookingDraft>) =>
  write({ ...read(), ...change });

// The draft as it is right now, for code that runs right after an update (moving on to the next step).
export const currentDraft = () => read();

// Leaving the wizard forgets the draft, unless holdBookingDraft() was called on the way out (the account step's detour to
// sign in, which comes back to review). The forgetting waits a tick, so React's development double-mount (unmount, then
// mount again straight away) doesn't wipe the answers the home page just handed over.
let mounted = 0;
let held = false;
let forgetting: ReturnType<typeof setTimeout> | undefined;

export const holdBookingDraft = () => {
  held = true;
};

export function useBookingDraftLifetime() {
  useEffect(() => {
    mounted += 1;
    held = false;
    clearTimeout(forgetting);
    return () => {
      mounted -= 1;
      forgetting = setTimeout(() => {
        if (mounted === 0 && !held) write(fresh());
      }, 0);
    };
  }, []);
}
