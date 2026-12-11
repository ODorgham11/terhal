"use client";

import { useEffect, useState, type ReactNode } from "react";
import { useLocale } from "next-intl";
import { AnimatePresence, motion, useAnimate, type Variants } from "motion/react";

// The customer site's motion. Short and soft: things settle into place rather than bounce. MotionConfig (in the host
// providers) turns the movement off for readers who ask for less motion, leaving the fades.
export const settle = [0.22, 1, 0.36, 1] as const;

// Which way the steps went: 1 forward, -1 back. Derived while rendering, from the step before.
export function useStepDirection(position: number) {
  const [trail, setTrail] = useState({ position, direction: 1 });
  if (trail.position !== position) {
    setTrail({ position, direction: position > trail.position ? 1 : -1 });
  }
  return trail.position === position ? trail.direction : position > trail.position ? 1 : -1;
}

const DISTANCE = 32;

const slide: Variants = {
  enter: ({ direction, rtl }: { direction: number; rtl: boolean }) => ({
    opacity: 0,
    x: DISTANCE * direction * (rtl ? -1 : 1),
  }),
  center: { opacity: 1, x: 0, transition: { duration: 0.32, ease: settle } },
  exit: ({ direction, rtl }: { direction: number; rtl: boolean }) => ({
    opacity: 0,
    x: -DISTANCE * 0.6 * direction * (rtl ? -1 : 1),
    transition: { duration: 0.16, ease: "easeIn" },
  }),
};

// One step of a flow (a wizard question, a sign-up step): the next one slides in from the reading direction's end, a
// previous one from its start, mirrored in Arabic. Keyed by `step`, so each starts fresh.
export function StepTransition({
  step,
  position,
  children,
}: {
  step: string;
  position: number;
  children: ReactNode;
}) {
  const rtl = useLocale() === "ar";
  const direction = useStepDirection(position);
  const custom = { direction, rtl };
  return (
    <AnimatePresence mode="wait" initial={false} custom={custom}>
      <motion.div
        key={step}
        custom={custom}
        variants={slide}
        initial="enter"
        animate="center"
        exit="exit"
      >
        {children}
      </motion.div>
    </AnimatePresence>
  );
}

// Rises into place on arrival, or when scrolled into view with `inView`. `delay` staggers a few in a row.
export function Reveal({
  children,
  delay = 0,
  inView = false,
  className,
  as = "div",
}: {
  children: ReactNode;
  delay?: number;
  inView?: boolean;
  className?: string;
  as?: "div" | "li" | "section";
}) {
  const Component = motion[as];
  const shown = { opacity: 1, y: 0, transition: { duration: 0.5, ease: settle, delay } };
  return (
    <Component
      className={className}
      initial={{ opacity: 0, y: 16 }}
      {...(inView
        ? { whileInView: shown, viewport: { once: true, margin: "0px 0px -10% 0px" } }
        : { animate: shown })}
    >
      {children}
    </Component>
  );
}

// A value that changes in place (a summary answer, a total): the new one rises in as the old one fades.
export function SwapText({ value, className }: { value: ReactNode; className?: string }) {
  return (
    <AnimatePresence initial={false} mode="popLayout">
      <motion.span
        key={typeof value === "string" || typeof value === "number" ? value : undefined}
        className={className ?? "inline-block"}
        initial={{ opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0, transition: { duration: 0.25, ease: settle } }}
        exit={{ opacity: 0, y: -6, transition: { duration: 0.12 } }}
      >
        {value}
      </motion.span>
    </AnimatePresence>
  );
}

// A photo that eases out of a slight zoom as the page opens.
export function Settle({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <motion.div
      className={className}
      initial={{ scale: 1.06 }}
      animate={{ scale: 1, transition: { duration: 1.6, ease: settle } }}
    >
      {children}
    </motion.div>
  );
}

// Shakes its content once each time `trigger` changes (a wrong password, a wrong code), without remounting it.
export function Shake({ trigger, children }: { trigger: number; children: ReactNode }) {
  const [scope, animate] = useAnimate();
  useEffect(() => {
    if (trigger === 0) return;
    void animate(scope.current, { x: [0, -8, 8, -5, 5, -2, 0] }, { duration: 0.42 });
  }, [trigger, animate, scope]);
  return <div ref={scope}>{children}</div>;
}
