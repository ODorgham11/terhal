// Accounts and sessions for every audience: admins (invitations, sign in with two-factor, password and two-factor resets,
// managing each other), staff (invitations, sign in, two-factor, password resets, their own account, the team), customers (sign up,
// verification, password resets, their own account, suspension by admins) and guests (a verified session without an
// account).
export { inviteFirstAdmin } from "./application/admin-invitations";
export { adminAccountRoutes } from "./http/admin-account-routes";
export { adminCustomerStatusRoutes } from "./http/admin-customer-routes";
export { adminInvitationRoutes } from "./http/admin-invitation-routes";
export { adminManagementRoutes } from "./http/admin-management-routes";
export { adminAuthRoutes } from "./http/admin-routes";
export { adminStaffRoutes } from "./http/admin-staff-routes";
export { customerAccountRoutes } from "./http/customer-account-routes";
export { customerAuthRoutes } from "./http/customer-routes";
export { guestRoutes } from "./http/guest-routes";
export { staffAccountRoutes } from "./http/staff-account-routes";
export { staffAuthRoutes } from "./http/staff-routes";
export { teamRoutes } from "./http/team-routes";
