import type { ContactChannel, Customer as CustomerResponse } from "@terhal/contracts";
import type { Customer } from "../../../../generated/prisma/client";
import { prisma } from "../../../platform/db/prisma";
import { AppError } from "../../../platform/errors/app-error";

// Prisma models never leave the server: every response is an explicit DTO, so new columns (and secrets like
// passwordHash or the verification hash) are never exposed by accident.
export const toCustomerResponse = (customer: Customer): CustomerResponse => ({
  id: customer.id,
  firstName: customer.firstName,
  lastName: customer.lastName,
  phone: customer.phone,
  secondPhone: customer.secondPhone,
  email: customer.email,
  status: customer.status,
  locale: customer.locale,
  emailVerified: customer.emailVerifiedAt !== null,
  phoneVerified: customer.phoneVerifiedAt !== null,
});

// An email or a phone (both already normalized by the contracts), and the channel a code for it goes by.
export const contactOf = (identifier: string) =>
  identifier.includes("@")
    ? ({ field: "email", via: "EMAIL" } as const)
    : ({ field: "phone", via: "WHATSAPP" } as const);

export const channelField = (via: ContactChannel) => (via === "EMAIL" ? "email" : "phone");
export const verifiedField = (via: ContactChannel) =>
  via === "EMAIL" ? "emailVerifiedAt" : "phoneVerifiedAt";

// The customer whose verified email or phone this is. Unverified contacts aren't unique and never sign anyone in.
export const findByVerifiedContact = (identifier: string) => {
  const { field, via } = contactOf(identifier);
  return prisma.customer.findFirst({
    where: { [field]: identifier, [verifiedField(via)]: { not: null } },
  });
};

// The sign up waiting on this email or phone: the account whose code went to it (one at most, Customer_pending_*).
export const findPendingSignUp = (identifier: string) => {
  const { field, via } = contactOf(identifier);
  return prisma.customer.findFirst({
    where: { [field]: identifier, status: "UNVERIFIED", verificationMethod: via },
  });
};

// The signed in customer. requireCustomer has already checked they exist and are active.
export const currentCustomer = async (customerId: string) => {
  const customer = await prisma.customer.findUnique({ where: { id: customerId } });
  if (!customer) {
    throw new AppError({
      code: "UNAUTHENTICATED",
      status: 401,
      detail: "You must be signed in to access this resource.",
    });
  }
  return toCustomerResponse(customer);
};

export const wrongCredentials = () =>
  new AppError({
    code: "INVALID_CREDENTIALS",
    status: 401,
    detail: "The email, phone number or password is incorrect.",
  });

export const customerInactive = () =>
  new AppError({
    code: "ACCOUNT_NOT_ACTIVE",
    status: 403,
    detail: "This account is not active.",
  });

export const verificationRequired = () =>
  new AppError({
    code: "VERIFICATION_REQUIRED",
    status: 403,
    detail: "Please verify your account with the code we sent you.",
  });
