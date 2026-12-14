"use client";

import { useState, type ReactNode } from "react";
import { IconBuildingStore, IconCar, IconPlus } from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import { useQuery } from "@tanstack/react-query";
import type { Driver, Trip, TripConflict, Vehicle } from "@terhal/contracts";
import { Avatar } from "@/components/staff/Avatar";
import { DriverDrawer } from "@/components/staff/fleet/DriverDrawer";
import { displayPhone } from "@/components/staff/fleet/format";
import { VehicleDrawer } from "@/components/staff/fleet/VehicleDrawer";
import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Checkbox } from "@/components/ui/Checkbox";
import { Dialog, DialogClose, DialogContent, DialogFooter } from "@/components/ui/Dialog";
import { Field } from "@/components/ui/Field";
import { Radio, RadioGroup } from "@/components/ui/Radio";
import { Dropdown, DropdownOption } from "@/components/ui/Dropdown";
import { call, isApiError, staffApi, useErrorMessage } from "@/lib/api";
import {
  AutoRunFields,
  autoRunInput,
  autoRunInvalid,
  autoRunOf,
  durationOf,
} from "../AutoRunFields";
import { useTripDates } from "../format";
import { useTripChanged } from "./cache";

type Props = { trip: Trip; open: boolean; onOpenChange: (open: boolean) => void };

type Mode = "internal" | "office";

// Our own driver and vehicle, or a partner office (its driver and vehicle when known). Opened fresh each time, so it
// starts from the trip's current assignment.
export function AssignDialog({ trip, open, onOpenChange }: Props) {
  const t = useTranslations("staff.trips.detail.assign");
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title={t("title", { code: trip.code })}
        description={t("description")}
        className="max-w-lg"
      >
        {open && <AssignForm trip={trip} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function AssignForm({ trip, onDone }: { trip: Trip; onDone: () => void }) {
  const t = useTranslations("staff.trips.detail.assign");
  const actions = useTranslations("staff.trips.detail");
  const cars = useTranslations("staff.trips.car");
  const errorMessage = useErrorMessage();
  const changed = useTripChanged();

  const [mode, setMode] = useState<Mode>(trip.office ? "office" : "internal");
  const [officeId, setOfficeId] = useState(trip.office?.id ?? "");
  const [driverId, setDriverId] = useState(trip.driver?.id ?? "");
  const [vehicleId, setVehicleId] = useState(trip.vehicle?.id ?? "");
  const [acknowledged, setAcknowledged] = useState(false);
  // On by default (a trip booked on the site has it on, waiting for a duration).
  const [autoRun, setAutoRun] = useState(() => autoRunOf(trip.durationMinutes, trip.autoRun));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Adding a driver or vehicle on the spot, in the fleet's own form over this dialog.
  const [adding, setAdding] = useState<"driver" | "vehicle" | null>(null);

  const candidates = useQuery({
    queryKey: ["staff", "trip", trip.id, "candidates"],
    queryFn: () =>
      call(staffApi.trips[":id"].assignment.candidates.$get({ param: { id: trip.id } })),
  });
  const offices = useQuery({
    queryKey: ["staff", "offices", "all"],
    queryFn: () => call(staffApi.offices.$get({ query: { limit: "100" } })),
    staleTime: 5 * 60_000,
  });

  // Our own people, or the chosen office's.
  const belongs = (item: { officeId: string | null }) =>
    mode === "office" ? item.officeId === officeId : item.officeId === null;
  const drivers = candidates.data?.drivers.filter(belongs) ?? [];
  const vehicles = candidates.data?.vehicles.filter(belongs) ?? [];
  const driver = drivers.find((candidate) => candidate.id === driverId);
  const vehicle = vehicles.find((candidate) => candidate.id === vehicleId);
  const conflicts = [...(driver?.conflicts ?? []), ...(vehicle?.conflicts ?? [])];

  const switchMode = (next: Mode) => {
    setMode(next);
    setDriverId("");
    setVehicleId("");
    setAcknowledged(false);
  };

  // A driver or vehicle just added: listed once the candidates are fetched again, then chosen. Its office (or none)
  // decides who runs the trip, so the choice moves there with it.
  const added = async (kind: "driver" | "vehicle", saved: Driver | Vehicle) => {
    const { data } = await candidates.refetch();
    const listed = (kind === "driver" ? data?.drivers : data?.vehicles)?.some(
      (candidate) => candidate.id === saved.id,
    );
    if (!listed) {
      setError(t(kind === "driver" ? "addedDriverHidden" : "addedVehicleHidden"));
      return;
    }
    setError(null);
    const office = saved.office?.id ?? null;
    if (office !== (mode === "office" ? officeId : null)) {
      setMode(office ? "office" : "internal");
      setOfficeId(office ?? "");
      if (kind === "driver") setVehicleId("");
      else setDriverId("");
    }
    if (kind === "driver") setDriverId(saved.id);
    else setVehicleId(saved.id);
    setAcknowledged(false);
  };

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await call(
        staffApi.trips[":id"].assignment.$put({
          param: { id: trip.id },
          json: {
            driverId: driverId || null,
            vehicleId: vehicleId || null,
            officeId: mode === "office" ? officeId || null : null,
            acknowledgeConflicts: acknowledged,
            ...autoRunInput(autoRun),
          },
        }),
      );
      await changed(trip.id);
      onDone();
    } catch (failure) {
      setError(
        isApiError(failure) && failure.code === "ASSIGNMENT_CONFLICT"
          ? t("conflictRefused")
          : errorMessage(failure),
      );
    } finally {
      setBusy(false);
    }
  };

  const ready =
    (mode === "office" ? Boolean(officeId) : Boolean(driverId && vehicleId)) &&
    !autoRunInvalid(autoRun);

  return (
    <div className="flex flex-col gap-5">
      {error && <Alert tone="danger" title={error} />}
      {candidates.isError && <Alert tone="danger" title={errorMessage(candidates.error)} />}

      <RadioGroup legend={t("who")}>
        <Radio
          name="mode"
          value="internal"
          label={t("internal")}
          checked={mode === "internal"}
          onChange={() => switchMode("internal")}
        />
        <Radio
          name="mode"
          value="office"
          label={t("office")}
          description={t("officeHint")}
          checked={mode === "office"}
          onChange={() => switchMode("office")}
        />
      </RadioGroup>

      {mode === "office" && (
        <Field label={t("officeLabel")}>
          <Dropdown
            value={officeId}
            onValueChange={(value) => {
              setOfficeId(value);
              setDriverId("");
              setVehicleId("");
            }}
            placeholder={offices.isPending ? actions("loading") : t("chooseOffice")}
            empty={t("noOffices")}
            disabled={offices.isPending}
          >
            {offices.data?.data.map((office) => (
              <DropdownOption
                key={office.id}
                value={office.id}
                label={office.name}
                detail={<span dir="ltr">{displayPhone(office.phone)}</span>}
                leading={<RowIcon icon={IconBuildingStore} />}
              />
            ))}
          </Dropdown>
        </Field>
      )}

      <Field
        label={t("driver")}
        optional={mode === "office"}
        labelAction={<AddButton onClick={() => setAdding("driver")}>{t("addDriver")}</AddButton>}
      >
        <Dropdown
          value={driverId}
          onValueChange={(value) => {
            setDriverId(value);
            setAcknowledged(false);
          }}
          placeholder={candidates.isPending ? actions("loading") : t("chooseDriver")}
          empty={t("noDrivers")}
          disabled={candidates.isPending || (mode === "office" && !officeId)}
        >
          {drivers.map((candidate) => (
            <DropdownOption
              key={candidate.id}
              value={candidate.id}
              label={`${candidate.firstName} ${candidate.lastName}`}
              detail={<span dir="ltr">{displayPhone(candidate.phone)}</span>}
              leading={<Avatar firstName={candidate.firstName} lastName={candidate.lastName} />}
              trailing={candidate.conflicts.length > 0 && <BusyBadge />}
            />
          ))}
        </Dropdown>
      </Field>

      <Field
        label={t("vehicle")}
        optional={mode === "office"}
        hint={t("vehicleHint")}
        labelAction={<AddButton onClick={() => setAdding("vehicle")}>{t("addVehicle")}</AddButton>}
      >
        <Dropdown
          value={vehicleId}
          onValueChange={(value) => {
            setVehicleId(value);
            setAcknowledged(false);
          }}
          placeholder={candidates.isPending ? actions("loading") : t("chooseVehicle")}
          empty={t("noVehicles")}
          disabled={candidates.isPending || (mode === "office" && !officeId)}
        >
          {vehicles.map((candidate) => (
            <DropdownOption
              key={candidate.id}
              value={candidate.id}
              label={`${candidate.make} ${candidate.model} · ${candidate.plateNumber}`}
              detail={`${cars(candidate.body)} · ${candidate.color}`}
              leading={<RowIcon icon={IconCar} />}
              trailing={candidate.conflicts.length > 0 && <BusyBadge />}
            />
          ))}
        </Dropdown>
      </Field>

      {/* Saving stays off until a duration is given; a typed one out of range says why. */}
      <AutoRunFields
        value={autoRun}
        onChange={setAutoRun}
        gap={5}
        invalid={autoRun.on && autoRun.hours !== "" && durationOf(autoRun) === null}
      />

      {conflicts.length > 0 && (
        <Alert tone="warning" title={t("conflictTitle")}>
          <ConflictList conflicts={conflicts} />
          <Checkbox
            className="mt-2"
            label={t("acknowledge")}
            checked={acknowledged}
            onChange={(event) => setAcknowledged(event.target.checked)}
          />
        </Alert>
      )}

      <DialogFooter>
        <DialogClose asChild>
          <Button variant="secondary">{actions("cancel")}</Button>
        </DialogClose>
        <Button
          onClick={save}
          loading={busy}
          disabled={!ready || (conflicts.length > 0 && !acknowledged)}
        >
          {t("submit")}
        </Button>
      </DialogFooter>

      {/* In office mode the new one starts under the chosen office; the vehicle starts on the trip's car. */}
      <DriverDrawer
        officeId={mode === "office" ? officeId || undefined : undefined}
        open={adding === "driver"}
        onOpenChange={(next) => setAdding(next ? "driver" : null)}
        onSaved={(saved) => void added("driver", saved)}
      />
      <VehicleDrawer
        officeId={mode === "office" ? officeId || undefined : undefined}
        body={trip.car}
        open={adding === "vehicle"}
        onOpenChange={(next) => setAdding(next ? "vehicle" : null)}
        onSaved={(saved) => void added("vehicle", saved)}
      />
    </div>
  );
}

function BusyBadge() {
  const t = useTranslations("staff.trips.detail.assign");
  return (
    <Badge tone="warning" className="shrink-0">
      {t("busy")}
    </Badge>
  );
}

// The same round icon as the trip's assignment card.
function RowIcon({ icon: Icon }: { icon: typeof IconCar }) {
  return (
    <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-surface-muted text-muted">
      <Icon aria-hidden className="size-4" stroke={1.75} />
    </span>
  );
}

function AddButton({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <Button type="button" variant="link" className="gap-1" onClick={onClick}>
      <IconPlus aria-hidden className="size-4" stroke={1.75} />
      {children}
    </Button>
  );
}

function ConflictList({ conflicts }: { conflicts: TripConflict[] }) {
  const { dateTime } = useTripDates();
  const unique = [...new Map(conflicts.map((conflict) => [conflict.id, conflict])).values()];
  return (
    <ul className="flex flex-col gap-0.5">
      {unique.map((conflict) => (
        <li key={conflict.id}>
          <span dir="ltr">{conflict.code}</span> · {dateTime(conflict.pickupDate)}
        </li>
      ))}
    </ul>
  );
}
