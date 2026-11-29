"use client";

import { useState } from "react";
import { cn } from "@/lib/cn";
import { toLatinDigits } from "@/lib/digits";
import { useFieldControl } from "./Field";

type CodeInputProps = {
  value: string;
  onChange: (value: string) => void;
  // Called once every box is filled, e.g. to submit.
  onComplete?: (value: string) => void;
  length?: number;
  disabled?: boolean;
  autoFocus?: boolean;
  id?: string;
  name?: string;
  className?: string;
};

// A one-time code (an emailed verification code, an authenticator code), shown one box per digit. Underneath it's a
// single transparent input over the boxes, so typing, Backspace, pasting, the phone's autofill and mobile keyboards all
// behave as in any text field, and the next box lights up as each digit lands. The digits always run left to right, as
// codes are read, even on an Arabic page. Controlled, so in a form wrap it in a Controller:
//
//   <Controller control={form.control} name="code" render={({ field }) => (
//     <Field label={t("code")} error={errors.code?.message}>
//       <CodeInput value={field.value} onChange={field.onChange} onComplete={() => submit()} />
//     </Field>
//   )} />
export function CodeInput({
  value,
  onChange,
  onComplete,
  length = 6,
  disabled,
  autoFocus,
  id,
  name,
  className,
}: CodeInputProps) {
  const field = useFieldControl({ id });
  const [focused, setFocused] = useState(false);
  const digits = value.slice(0, length);
  // The box the next digit goes in; the last one once they're all filled.
  const active = Math.min(digits.length, length - 1);

  return (
    <div dir="ltr" className={cn("relative flex w-fit gap-2", className)}>
      {Array.from({ length }, (_, index) => (
        <div
          key={index}
          aria-hidden
          className={cn(
            "flex size-11 items-center justify-center rounded-lg border border-input bg-surface text-lg font-semibold text-foreground tabular-nums transition-colors sm:size-12",
            field["aria-invalid"] && "border-danger",
            focused && index === active && "border-ring ring-2 ring-ring/25",
            disabled && "opacity-60",
          )}
        >
          {digits[index] ??
            (focused && index === active && (
              <span className="h-5 w-px animate-pulse bg-foreground" />
            ))}
        </div>
      ))}
      <input
        id={field.id}
        name={name}
        value={digits}
        onChange={(event) => {
          // Arabic-Indic digits typed on an Arabic keyboard count too; anything else is dropped.
          const next = toLatinDigits(event.target.value).replace(/\D/g, "").slice(0, length);
          onChange(next);
          if (next.length === length && digits.length !== length) onComplete?.(next);
        }}
        // Keep the caret at the end: the code is edited from its end, like the boxes show.
        onSelect={(event) => {
          const input = event.currentTarget;
          const end = input.value.length;
          if (input.selectionStart !== end || input.selectionEnd !== end) {
            input.setSelectionRange(end, end);
          }
        }}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        maxLength={length}
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="[0-9]*"
        spellCheck={false}
        disabled={disabled}
        autoFocus={autoFocus}
        aria-describedby={field["aria-describedby"]}
        aria-invalid={field["aria-invalid"]}
        className="absolute inset-0 size-full cursor-text appearance-none border-0 bg-transparent text-transparent caret-transparent outline-none selection:bg-transparent disabled:cursor-not-allowed"
      />
    </div>
  );
}
