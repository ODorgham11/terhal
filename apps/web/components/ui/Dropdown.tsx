"use client";

import { Children, type ReactNode } from "react";
import { Select as Primitive } from "radix-ui";
import { IconCheck, IconChevronDown } from "@tabler/icons-react";
import { cn } from "@/lib/cn";
import { controlClasses, useFieldControl } from "./Field";

type DropdownProps = {
  value: string;
  onValueChange: (value: string) => void;
  // Shown while nothing is chosen ("Choose a driver").
  placeholder?: ReactNode;
  // Shown in the open list when there are no options.
  empty?: ReactNode;
  disabled?: boolean;
  id?: string;
  "aria-invalid"?: boolean;
  className?: string;
  children: ReactNode;
};

// A choice from a list whose rows say more than a word: a driver with their phone, a car with its plate, a class.
// Closed, it looks like the other inputs; open, like the app's menus. On Radix Select: arrow keys, typeahead, Escape,
// screen readers, and it opens below the field in either direction. Inside a Field it takes the label and error like
// any control. For a short list of plain words, Select (the native one) is still fine.
//
//   <Field label={t("driver")}>
//     <Dropdown value={driverId} onValueChange={setDriverId} placeholder={t("chooseDriver")}>
//       {drivers.map((driver) => (
//         <DropdownOption key={driver.id} value={driver.id} label={driver.name} detail={driver.phone} />
//       ))}
//     </Dropdown>
//   </Field>
export function Dropdown({
  value,
  onValueChange,
  placeholder,
  empty,
  disabled,
  className,
  children,
  ...props
}: DropdownProps) {
  const control = useFieldControl(props);
  const none = Children.toArray(children).length === 0;

  return (
    <Primitive.Root value={value} onValueChange={onValueChange} disabled={disabled}>
      <Primitive.Trigger
        {...control}
        className={cn(
          controlClasses,
          "flex h-10 items-center justify-between gap-2 text-start data-placeholder:text-muted",
          className,
        )}
      >
        <span className="min-w-0 flex-1 truncate">
          <Primitive.Value placeholder={placeholder} />
        </span>
        <Primitive.Icon asChild>
          <IconChevronDown aria-hidden className="size-4 shrink-0 text-muted" />
        </Primitive.Icon>
      </Primitive.Trigger>
      <Primitive.Portal>
        <Primitive.Content
          position="popper"
          sideOffset={6}
          className="animate-dropdown z-50 max-h-[min(20rem,var(--radix-select-content-available-height))] w-(--radix-select-trigger-width) min-w-44 overflow-hidden rounded-lg border border-border bg-surface shadow-lg"
        >
          <Primitive.Viewport className="p-1">
            {none && empty ? <p className="px-2.5 py-2 text-sm text-muted">{empty}</p> : children}
          </Primitive.Viewport>
        </Primitive.Content>
      </Primitive.Portal>
    </Primitive.Root>
  );
}

type DropdownOptionProps = {
  value: string;
  // What the field shows once it's chosen.
  label: ReactNode;
  // A second line in the list: a phone, a plate, a description.
  detail?: ReactNode;
  // Before the text: an avatar or an icon.
  leading?: ReactNode;
  // After the text, in the list only: a badge such as "has a trip close by".
  trailing?: ReactNode;
  disabled?: boolean;
};

export function DropdownOption({
  value,
  label,
  detail,
  leading,
  trailing,
  disabled,
}: DropdownOptionProps) {
  return (
    <Primitive.Item
      value={value}
      disabled={disabled}
      className="relative flex cursor-pointer items-center gap-2.5 rounded-md py-2 ps-2.5 pe-8 text-sm text-foreground outline-none select-none data-disabled:pointer-events-none data-disabled:opacity-50 data-highlighted:bg-hover"
    >
      {leading}
      <span className="flex min-w-0 flex-1 flex-col">
        <Primitive.ItemText>
          <span className="block truncate">{label}</span>
        </Primitive.ItemText>
        {detail && <span className="truncate text-xs text-muted">{detail}</span>}
      </span>
      {trailing}
      <Primitive.ItemIndicator className="absolute end-2.5 flex items-center">
        <IconCheck aria-hidden className="size-4 text-primary" stroke={2} />
      </Primitive.ItemIndicator>
    </Primitive.Item>
  );
}
