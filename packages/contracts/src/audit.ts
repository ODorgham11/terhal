import { z } from "zod";

// Every recorded event. Kept in one place so the log stays searchable by a fixed set of names.
export const auditActions = {
  INVITATION_SENT: "admin.invitation.sent",
  INVITATION_REVOKED: "admin.invitation.revoked",
  INVITATION_TOTP_ISSUED: "admin.invitation.totp_issued",
  INVITATION_ACCEPT_FAILED: "admin.invitation.accept_failed",
  INVITATION_ACCEPTED: "admin.invitation.accepted",
  TOTP_ENABLED: "admin.totp.enabled",
  SIGN_IN_PASSWORD_FAILED: "admin.sign_in.password_failed",
  SIGN_IN_PASSWORD_PASSED: "admin.sign_in.password_passed",
  SIGN_IN_TOTP_FAILED: "admin.sign_in.totp_failed",
  SIGN_IN_BLOCKED: "admin.sign_in.blocked",
  SIGN_IN_SUCCEEDED: "admin.sign_in.succeeded",
  SESSION_REVOKED: "admin.session.revoked",
  SIGN_OUT: "admin.sign_out",
  STAFF_INVITED: "admin.staff.invited",
  // A wrong or reused authenticator code (or a wrong current password) where an action asks for one again. `after`
  // says which action (`purpose`) and why (`reason`).
  STEP_UP_FAILED: "admin.step_up.failed",
  PASSWORD_RESET_REQUESTED: "admin.password.reset_requested",
  PASSWORD_RESET: "admin.password.reset",
  PASSWORD_CHANGED: "admin.password.changed",
  ACCOUNT_DEACTIVATED: "admin.account.deactivated",
  ACCOUNT_REACTIVATED: "admin.account.reactivated",
  // Another admin cleared an admin's authenticator and emailed them a link to set up a new one.
  TOTP_RESET: "admin.totp.reset",
  TOTP_RESET_ISSUED: "admin.totp.reset_issued",
  TOTP_RESET_CONFIRM_FAILED: "admin.totp.reset_confirm_failed",

  // Fleet and offices, changed by staff in the dashboard.
  DRIVER_CREATED: "fleet.driver.created",
  DRIVER_UPDATED: "fleet.driver.updated",
  DRIVER_ARCHIVED: "fleet.driver.archived",
  DRIVER_RESTORED: "fleet.driver.restored",
  // A payout or a manual adjustment on the driver's ledger.
  DRIVER_TRANSACTION_RECORDED: "fleet.driver.transaction_recorded",
  VEHICLE_CREATED: "fleet.vehicle.created",
  VEHICLE_UPDATED: "fleet.vehicle.updated",
  VEHICLE_ARCHIVED: "fleet.vehicle.archived",
  VEHICLE_RESTORED: "fleet.vehicle.restored",
  VEHICLE_IMAGE_ADDED: "fleet.vehicle.image_added",
  VEHICLE_IMAGE_DELETED: "fleet.vehicle.image_deleted",
  VEHICLE_IMAGES_REORDERED: "fleet.vehicle.images_reordered",
  OFFICE_CREATED: "fleet.office.created",
  OFFICE_UPDATED: "fleet.office.updated",
  OFFICE_ARCHIVED: "fleet.office.archived",
  OFFICE_RESTORED: "fleet.office.restored",

  // Managing staff, by an admin or by a staff member with the team permission (the actor says which). STAFF_INVITED
  // above covers invitations from both.
  STAFF_INVITATION_REVOKED: "staff.invitation.revoked",
  STAFF_INVITATION_RESENT: "staff.invitation.resent",
  STAFF_PERMISSIONS_CHANGED: "staff.permissions_changed",
  STAFF_SUSPENDED: "staff.suspended",
  STAFF_REACTIVATED: "staff.reactivated",
  STAFF_DELETED: "staff.deleted",
  // A staff member's authenticator, for those whose permissions need one: set up, a wrong or reused code after a
  // correct password (`after` says which), and an admin clearing it when they lost their phone.
  STAFF_TOTP_ENABLED: "staff.totp.enabled",
  STAFF_TOTP_FAILED: "staff.totp.failed",
  STAFF_TOTP_RESET: "staff.totp.reset",
  // A staff member changing their own password while signed in.
  STAFF_PASSWORD_CHANGED: "staff.password.changed",

  // An admin suspending or reactivating a customer; `after` carries the reason.
  CUSTOMER_SUSPENDED: "customer.suspended",
  CUSTOMER_REACTIVATED: "customer.reactivated",

  // Locations, changed from the admin panel or the dashboard. A delete's `after` lists every location it removed.
  LOCATION_CREATED: "location.created",
  LOCATION_UPDATED: "location.updated",
  LOCATION_DELETED: "location.deleted",
  LOCATION_RESTORED: "location.restored",
  TRIP_CLASS_CREATED: "trip_class.created",
  TRIP_CLASS_UPDATED: "trip_class.updated",
  TRIP_CLASS_ARCHIVED: "trip_class.archived",
  TRIP_CLASS_RESTORED: "trip_class.restored",
  BRAND_CREATED: "brand.created",
  BRAND_UPDATED: "brand.updated",
  BRAND_ARCHIVED: "brand.archived",
  BRAND_RESTORED: "brand.restored",
  // Price changes keep the price before and after (P5), one entry per row, bulk uploads included.
  PRICING_CREATED: "pricing.created",
  PRICING_UPDATED: "pricing.updated",
  PRICING_DELETED: "pricing.deleted",
  // The extras' rates, before and after.
  EXTRA_RATES_UPDATED: "extra_rates.updated",
} as const;

export type AuditAction = (typeof auditActions)[keyof typeof auditActions];

const actions = Object.values(auditActions) as [AuditAction, ...AuditAction[]];

// A query parameter sent once arrives as a string and sent several times as an array, so accept both.
const many = <T extends z.ZodType>(schema: T, error: string) =>
  z
    .union([schema, z.array(schema)], { error })
    .transform((value) => (Array.isArray(value) ? value : [value]) as z.output<T>[]);

const Id = (label: string) =>
  z
    .string()
    .trim()
    .min(1, `${label} is required.`)
    .max(100, `${label} must contain 100 characters at most.`);

export const ListAuditLogs = z
  .object({
    limit: z.coerce
      .number({ error: "Limit must be a number." })
      .int("Limit must be a whole number.")
      .min(1, "Limit must be at least 1.")
      .max(100, "Limit must be 100 at most.")
      .default(50),
    // Only columns that are never empty, so paging a sort never skips or repeats a log.
    sort: z
      .enum(["createdAt", "action", "entityType"], {
        error: "Sort must be createdAt, action or entityType.",
      })
      .default("createdAt"),
    order: z.enum(["asc", "desc"], { error: "Order must be asc or desc." }).default("desc"),
    // The id of the last log on the current page. The next page starts right after it.
    cursor: Id("Cursor").optional(),
    action: many(z.enum(actions), "Unknown action.").optional(),
    adminId: Id("Admin").optional(),
    staffId: Id("Staff member").optional(),
    // Only the events with nobody behind them: the seed, jobs, or a failed sign in for an email that isn't an admin.
    system: z
      .enum(["true", "false"], { error: "System must be true or false." })
      .transform((value) => value === "true")
      .optional(),
    entityType: Id("Entity type").optional(),
    entityId: Id("Entity").optional(),
    from: z.iso
      .datetime({ offset: true, error: "From must be a date and time." })
      .transform((value) => new Date(value))
      .optional(),
    to: z.iso
      .datetime({ offset: true, error: "To must be a date and time." })
      .transform((value) => new Date(value))
      .optional(),
    q: z.string().trim().max(100, "Search must contain 100 characters at most.").optional(),
  })
  .refine((query) => [query.adminId, query.staffId, query.system].filter(Boolean).length <= 1, {
    message: "Filter by an admin, a staff member or system events, one at a time.",
    path: ["system"],
  })
  .refine((query) => !(query.from && query.to) || query.from <= query.to, {
    message: "From must be before to.",
    path: ["from"],
  });

export type ListAuditLogs = z.output<typeof ListAuditLogs>;

const Json = z.unknown();

export const AuditLog = z
  .object({
    id: z.string(),
    action: z.enum(actions),
    entityType: z.string(),
    entityId: z.string(),
    ipAddress: z.string().nullable(),
    before: Json.nullable(),
    after: Json.nullable(),
    createdAt: z.iso.datetime(),
    admin: z
      .object({ id: z.string(), firstName: z.string(), lastName: z.string(), email: z.string() })
      .nullable()
      .meta({ description: "The admin who did it, if an admin did." }),
    staff: z
      .object({ id: z.string(), firstName: z.string(), lastName: z.string(), email: z.string() })
      .nullable()
      .meta({
        description:
          "The staff member who did it, from the dashboard. Both are null for the system.",
      }),
  })
  .meta({ id: "AuditLog" });
