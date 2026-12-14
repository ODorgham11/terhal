"use client";

import { useLocale, useTranslations } from "next-intl";
import { useQuery } from "@tanstack/react-query";
import { Dropdown, DropdownOption } from "@/components/ui/Dropdown";
import { tripClassesQuery } from "../queries";
import { useLocalName } from "../trips/format";

type Named = { id: string; nameEn: string; nameAr: string };

// Choose a trip class: its name, and its description under it in the list. `current` is a class the trip already has
// that may since have been archived, listed so it still shows.
export function ClassDropdown({
  value,
  onChange,
  placeholder,
  current,
}: {
  value: string;
  onChange: (classId: string) => void;
  placeholder?: string;
  current?: Named;
}) {
  const t = useTranslations("staff.trips.detail");
  const name = useLocalName();
  const locale = useLocale();
  const classes = useQuery(tripClassesQuery);
  const list = classes.data?.data ?? [];
  const archived = current && !list.some((tripClass) => tripClass.id === current.id);

  return (
    <Dropdown
      value={value}
      onValueChange={onChange}
      placeholder={classes.isPending ? t("loading") : placeholder}
      disabled={classes.isPending}
    >
      {archived && <DropdownOption value={current.id} label={name(current)} />}
      {list.map((tripClass) => (
        <DropdownOption
          key={tripClass.id}
          value={tripClass.id}
          label={name(tripClass)}
          detail={
            (locale === "ar" ? tripClass.descriptionAr : tripClass.descriptionEn) ?? undefined
          }
        />
      ))}
    </Dropdown>
  );
}
