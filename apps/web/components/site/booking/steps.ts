import { Phone } from "@terhal/contracts";
import type { Booker } from "@/components/session/RequireSession";
import { addressedEnds, type BookingDraft } from "./draft";
import { pickupInstant, pickupProblem } from "./quote";

// The booking wizard's steps in order: one question each (the Figma's flow). The first ten are numbered "Step n of 10";
// the account steps and the review come after.
export const stepIds = [
  "pickup",
  "dropoff",
  "when",
  "passengers",
  "luggage",
  "trip",
  "class",
  "car",
  "rider",
  "riderDetails",
  "notes",
  "account",
  "guestName",
  "guestContact",
  "guestCode",
  "review",
] as const;
export type StepId = (typeof stepIds)[number];

export const QUESTION_COUNT = 10;

export const riderDetailsValid = (draft: { clientName: string; clientPhone: string }) =>
  draft.clientName.trim().length >= 2 && Phone.safeParse(draft.clientPhone).success;

export type QuestionStep = Exclude<
  StepId,
  "account" | "guestName" | "guestContact" | "guestCode" | "review"
>;

// Which numbered question a step is: rider details share number 9 with the rider.
export const questionNumber: Record<QuestionStep, number> = {
  pickup: 1,
  dropoff: 2,
  when: 3,
  passengers: 4,
  luggage: 5,
  trip: 6,
  class: 7,
  car: 8,
  rider: 9,
  riderDetails: 9,
  notes: 10,
};

export const isQuestion = (step: StepId): step is QuestionStep => step in questionNumber;

// `guests` is false when booking without an account isn't offered (useGuestCodes).
export type BookerState = { booker: Booker | null; guestUnverified: boolean; guests: boolean };

// The steps this booking goes through: rider details only for someone else, the account steps only while nobody is
// booking yet, the guest steps only for a guest.
export function flowOf(draft: BookingDraft, { booker, guests }: BookerState): StepId[] {
  return stepIds.filter((step) => {
    if (step === "riderDetails") return draft.rider === "someone";
    if (step === "account") return !booker;
    if (step === "guestName" || step === "guestContact" || step === "guestCode") {
      return !booker && guests && draft.bookAs === "guest";
    }
    return true;
  });
}

// Whether a step's question has an answer the API will take. The class and car are checked against the quote by
// their steps; here it's enough that one was picked.
export function answered(
  step: StepId,
  draft: BookingDraft,
  { booker, guestUnverified, guests }: BookerState,
) {
  switch (step) {
    case "pickup":
      return draft.pickup !== null;
    case "dropoff":
      return draft.dropoff !== null && draft.dropoff.id !== draft.pickup?.id;
    case "when":
      return pickupProblem(pickupInstant(draft.date, draft.time)) === null;
    case "passengers":
    case "luggage":
      return true;
    case "notes": {
      // Asked again when an end has become a whole governorate since: "child seat please" isn't its address.
      const ends = addressedEnds(draft);
      return (
        ends.length === 0 ||
        (draft.notes.trim() !== "" && ends.every((end) => draft.notesFor.includes(end)))
      );
    }
    case "trip":
      return (
        draft.withReturn === false ||
        (draft.withReturn === true &&
          pickupProblem(
            pickupInstant(draft.returnDate, draft.returnTime),
            pickupInstant(draft.date, draft.time),
          ) === null)
      );
    case "class":
      return draft.classId !== null;
    case "car":
      return draft.car !== null;
    case "rider":
      return draft.rider !== null;
    case "riderDetails":
      return riderDetailsValid(draft);
    case "account":
      return booker !== null || (guests && draft.bookAs === "guest");
    case "guestName":
      return draft.guestFirstName.trim().length >= 2 && draft.guestLastName.trim().length >= 2;
    case "guestContact":
      // The code step says where the code went, so the page has to have sent it: after a reload it's asked again.
      return booker !== null || (guestUnverified && draft.guestCodeSentTo !== null);
    case "guestCode":
      return booker !== null;
    case "review":
      return false;
  }
}

// The furthest step the customer may be on: the first one not answered yet.
export function firstOpen(flow: StepId[], draft: BookingDraft, state: BookerState): StepId {
  return flow.find((step) => !answered(step, draft, state)) ?? "review";
}
