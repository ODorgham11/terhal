import { adminApi, call } from "@/lib/api";

// The admins page's requests. Inviting, deactivating, reactivating and resetting two-factor each take a current code
// from the signed-in admin's authenticator; revoking an invitation doesn't.
export const adminsApi = {
  adminsKey: ["admin", "admins", "list"],
  invitationsKey: ["admin", "admins", "invitations"],
  admins: () => call(adminApi.admins.$get()),
  invitations: () => call(adminApi.invitations.$get()),
  invite: (email: string, code: string) =>
    call(adminApi.invitations.$post({ json: { email, code } })),
  revoke: (id: string) => call(adminApi.invitations[":id"].$delete({ param: { id } })),
  deactivate: (id: string, code: string) =>
    call(adminApi.admins[":id"].deactivate.$post({ param: { id }, json: { code } })),
  reactivate: (id: string, code: string) =>
    call(adminApi.admins[":id"].reactivate.$post({ param: { id }, json: { code } })),
  resetTwoFactor: (id: string, code: string) =>
    call(adminApi.admins[":id"].reset["two-factor"].$post({ param: { id }, json: { code } })),
};
