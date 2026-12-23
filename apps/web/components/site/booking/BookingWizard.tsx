"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { IconX } from "@tabler/icons-react";
import { useGuestCodes } from "@/components/providers/GuestCodes";
import { SiteLogo } from "@/components/site/SiteHeader";
import { useBooker } from "@/components/session/RequireSession";
import { Skeleton } from "@/components/ui/Skeleton";
import { siteRoutes } from "@/lib/session/routes";
import { useGuest } from "@/lib/session/sessions";
import { cn } from "@/lib/cn";
import { AnimatePresence, motion } from "motion/react";
import { settle, StepTransition } from "@/components/site/motion";
import { currentDraft, useBookingDraft, useBookingDraftLifetime } from "./draft";
import { classChoices, useQuote } from "./quote";
import {
  answered,
  firstOpen,
  flowOf,
  isQuestion,
  QUESTION_COUNT,
  questionNumber,
  stepIds,
  type BookerState,
  type StepId,
} from "./steps";
import {
  GuestCodeStep,
  GuestContactStep,
  GuestNameStep,
  HowToBookStep,
} from "./steps/AccountSteps";
import { CarStep, ClassStep, NotesStep, RiderDetailsStep, RiderStep } from "./steps/ChoiceSteps";
import { ReviewStep } from "./steps/ReviewStep";
import {
  DropoffStep,
  LuggageStep,
  PassengersStep,
  PickupStep,
  TripStep,
  WhenStep,
  type StepProps,
} from "./steps/TripSteps";
import { TripSummary } from "./TripSummary";

const isStep = (value: string): value is StepId => (stepIds as readonly string[]).includes(value);

// The step in the address bar (/book#when), so the browser's back button goes back a question.
function useHashStep() {
  const [hash, setHash] = useState<string | null>(null);
  useEffect(() => {
    const read = () => setHash(window.location.hash.slice(1));
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);
  const go = useCallback((step: StepId, replace = false) => {
    if (replace) {
      window.history.replaceState(null, "", `#${step}`);
      setHash(step);
    } else {
      window.location.hash = step;
    }
    window.scrollTo({ top: 0 });
  }, []);
  return [hash, go] as const;
}

function WizardHeader({ label }: { label: string }) {
  const t = useTranslations("site.book");
  return (
    <header className="border-b border-border bg-background">
      <div className="flex h-16 items-center justify-between gap-4 px-5 md:h-18 md:px-10 xl:px-20">
        <SiteLogo />
        <p className="hidden text-sm font-medium text-muted sm:block">{label}</p>
        <Link
          href={siteRoutes.home}
          className="flex items-center gap-2 rounded-sm text-sm font-medium text-foreground hover:text-primary focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          {t("exit")}
          <IconX aria-hidden className="size-4.5" stroke={1.75} />
        </Link>
      </div>
    </header>
  );
}

// The booking wizard: one question per page, with "Your trip" beside it on a wide screen. Answers live in the draft
// (in memory, gone once the customer leaves); the step lives in the address bar. A step can't be opened before the ones
// it depends on are answered: asking for one sends the customer to the first open question instead.
export function BookingWizard() {
  const t = useTranslations("site.book");
  const [draft, update] = useBookingDraft();
  useBookingDraftLifetime();
  const bookerSession = useBooker();
  const guest = useGuest();
  const [hash, go] = useHashStep();
  const quote = useQuote(draft);
  const guestCodes = useGuestCodes();

  const settled = hash !== null && bookerSession.status !== "loading" && guest.status !== "loading";
  const state: BookerState = {
    booker: bookerSession.status === "signed-in" ? bookerSession.user : null,
    guestUnverified: guest.status === "unverified",
    guests: guestCodes !== null,
  };
  const flow = flowOf(draft, state);
  const open = firstOpen(flow, draft, state);
  const allowed = (step: StepId) => flow.includes(step) && flow.indexOf(step) <= flow.indexOf(open);
  const step: StepId = hash && isStep(hash) && allowed(hash) ? hash : open;

  // Fix the address bar when it named a step that can't be shown yet (or none).
  useEffect(() => {
    if (settled && hash !== step) go(step, true);
  }, [settled, hash, step, go]);

  // A change of passengers or luggage can leave the chosen class or car too small: drop the choice.
  useEffect(() => {
    if (!quote.data) return;
    const choice = classChoices(quote.data.options, draft.withReturn === true).find(
      (candidate) => candidate.id === draft.classId,
    );
    if (draft.classId && (!choice || !choice.fits)) update({ classId: null, car: null });
    else if (draft.car && !choice?.options.find((option) => option.car === draft.car)?.fits) {
      update({ car: null });
    }
  }, [quote.data, draft.classId, draft.car, draft.withReturn, update]);

  // On to the next question, past a drop-off the home page's booking box already answered: picking the pickup then
  // goes straight on to when, instead of asking for the drop-off again. Back still reaches it.
  const next = () => {
    const latest = currentDraft();
    const order = flowOf(latest, state);
    let following = order[order.indexOf(step) + 1];
    if (following === "dropoff" && answered("dropoff", latest, state)) {
      following = order[order.indexOf("dropoff") + 1];
    }
    if (following) go(following);
  };
  const index = flow.indexOf(step);
  const reviewing = settled && step === "review";
  const back = index > 0 ? () => go(flow[index - 1] ?? "pickup") : undefined;

  const label = isQuestion(step)
    ? t("stepOf", { number: questionNumber[step], count: QUESTION_COUNT, name: t(`names.${step}`) })
    : step === "review"
      ? t("lastStep")
      : t("almostDone");

  const props: StepProps = { draft, update, next, back };
  const steps: Record<Exclude<StepId, "review">, React.ReactNode> = {
    pickup: <PickupStep {...props} />,
    dropoff: <DropoffStep {...props} />,
    when: <WhenStep {...props} />,
    passengers: <PassengersStep {...props} />,
    luggage: <LuggageStep {...props} />,
    trip: <TripStep {...props} />,
    class: <ClassStep {...props} />,
    car: <CarStep {...props} />,
    rider: <RiderStep {...props} />,
    riderDetails: <RiderDetailsStep {...props} />,
    notes: <NotesStep {...props} />,
    account: <HowToBookStep {...props} />,
    guestName: <GuestNameStep {...props} />,
    guestContact: <GuestContactStep {...props} />,
    guestCode: <GuestCodeStep {...props} />,
  };

  return (
    <div className="flex min-h-dvh flex-col bg-background">
      <WizardHeader label={settled ? label : ""} />
      <div className="h-0.75 bg-border" aria-hidden>
        <div
          className="h-full bg-primary transition-[width] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]"
          style={{ width: settled ? `${String(((index + 1) / flow.length) * 100)}%` : "0%" }}
        />
      </div>
      {/* The review is laid out on its own (wide, no summary panel), so moving to or from it fades the whole layout
          over instead of sliding one step while the frame around it jumps. */}
      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={reviewing ? "review" : "questions"}
          className="flex flex-1"
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0, transition: { duration: 0.32, ease: settle } }}
          exit={{ opacity: 0, transition: { duration: 0.14, ease: "easeIn" } }}
        >
          <main
            className={cn(
              "min-w-0 flex-1 px-5 pt-8 pb-12 md:px-10 md:pt-16 lg:pt-22",
              // The review has no summary panel beside it, so it spreads across the page.
              reviewing ? "lg:px-16 xl:px-24" : "lg:ps-24 lg:pe-16 xl:ps-40 xl:pe-30",
            )}
          >
            {!settled ? (
              <div className="flex max-w-140 flex-col gap-4">
                <Skeleton className="h-4 w-24" />
                <Skeleton className="h-12 w-4/5" />
                <Skeleton className="h-13 w-full rounded-xl" />
              </div>
            ) : reviewing ? (
              state.booker && <ReviewStep draft={draft} booker={state.booker} goTo={go} />
            ) : (
              // Keyed by step, so each question starts fresh (its own "tried" state, autofocus).
              <StepTransition step={step} position={index}>
                {step !== "review" && steps[step]}
              </StepTransition>
            )}
          </main>
          {settled && !reviewing && (
            <div className="hidden w-110 shrink-0 border-s border-border bg-surface px-12 pt-14 pb-10 lg:block">
              <TripSummary
                draft={draft}
                current={step}
                reachable={(candidate) => allowed(candidate) && answered(candidate, draft, state)}
                goTo={go}
              />
            </div>
          )}
        </motion.div>
      </AnimatePresence>
    </div>
  );
}
