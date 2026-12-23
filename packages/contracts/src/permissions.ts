import { z } from "zod";

// What a staff member may do in the dashboard. Stored on Staff.permissions as a list of these; the API checks them on
// every request, the dashboard only uses them to hide what can't be used.
export const staffPermissions = [
  // See and run trips: create, confirm, cancel, assign drivers and vehicles, review reports.
  "trips",
  // Drivers, vehicles and offices.
  "fleet",
  // Trip classes and the price list.
  "pricing",
  "customers",
  // Invite staff, change their permissions, suspend them.
  "team",
  "analytics",
] as const;

export const StaffPermission = z.enum(staffPermissions).meta({ id: "StaffPermission" });
export type StaffPermission = z.infer<typeof StaffPermission>;

// Whether these permissions are worth a second factor at sign in: `pricing` can change what every trip costs, and `team`
// can grant any permission, so it equals full access. Everyone else signs in with a password alone.
export const needsTwoFactor = (permissions: readonly StaffPermission[]) =>
  permissions.includes("team") || permissions.includes("pricing");

export const StaffPermissions = z
  .array(StaffPermission)
  .transform((permissions) => [...new Set(permissions)])
  .meta({ id: "StaffPermissions" });
