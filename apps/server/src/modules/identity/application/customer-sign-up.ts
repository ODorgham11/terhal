import type { ContactChannel, CustomerSignUp } from "@terhal/contracts";
import type { Customer } from "../../../../generated/prisma/client";
import { hash } from "../../../platform/crypto/passwords";
import { violatedUniqueIndex } from "../../../platform/db/errors";
import { prisma } from "../../../platform/db/prisma";
import { AppError } from "../../../platform/errors/app-error";
import { MAX_VERIFICATION_ATTEMPTS } from "../domain/verification-codes";
import { channelField, findPendingSignUp, toCustomerResponse, verifiedField } from "./customers";
import {
  type CodeDestination,
  checkCode,
  deliverVerificationCode,
  newVerificationCode,
  wrongCode,
} from "./verification-codes";

const alreadyExists = () =>
  new AppError({
    code: "ACCOUNT_ALREADY_EXISTS",
    status: 409,
    detail: "An account with this email or phone number already exists. Please sign in instead.",
  });

// Where an account's code goes: the contact its sign up chose (verifyBy), by email or on WhatsApp.
const destinationOf = (
  customer: Pick<Customer, "email" | "phone">,
  via: ContactChannel,
): CodeDestination => ({ via, to: customer[channelField(via)] });

// Creates an unverified account and sends a code to the contact chosen to verify it with: the email, or the phone on
// WhatsApp. The customer has no session until they enter the code. Only verified contacts are taken: an unverified one
// on another account (a typo, or someone else's number) doesn't block this sign up. An earlier sign up still waiting on
// the same contact is replaced, so the code finds one account.
export const signUp = async ({
  firstName,
  lastName,
  phone,
  email,
  password,
  locale,
  verifyBy,
}: CustomerSignUp) => {
  const existing = await prisma.customer.findFirst({
    where: {
      OR: [
        { email, emailVerifiedAt: { not: null } },
        { phone, phoneVerifiedAt: { not: null } },
      ],
    },
    select: { id: true },
  });
  if (existing) throw alreadyExists();

  const { code, columns } = newVerificationCode();
  const passwordHash = await hash(password);
  const contact = verifyBy === "EMAIL" ? { email } : { phone };

  // The unique indexes still catch two sign ups racing for the same contact, or a verification landing in between.
  const customer = await prisma
    .$transaction(async (tx) => {
      // An abandoned sign up never became anyone's account; one that staff already booked for stays.
      await tx.customer.deleteMany({
        where: {
          ...contact,
          status: "UNVERIFIED",
          verificationMethod: verifyBy,
          trips: { none: {} },
        },
      });
      return tx.customer.create({
        data: {
          firstName,
          lastName,
          phone,
          email,
          locale,
          passwordHash,
          status: "UNVERIFIED",
          ...columns,
          verificationMethod: verifyBy,
        },
      });
    })
    .catch((error: unknown) => {
      throw violatedUniqueIndex(error) ? alreadyExists() : error;
    });

  await deliverVerificationCode(destinationOf(customer, verifyBy), code, locale);
  return toCustomerResponse(customer);
};

// Confirms the account with the code sent to `identifier` (the email or phone its sign up chose) and activates it, that
// contact verified. The caller then starts a session.
export const verifyCustomer = async (identifier: string, code: string) => {
  const customer = await findPendingSignUp(identifier);

  // No sign up waiting on it reads as a wrong code, so this doesn't reveal which emails or phones have accounts.
  if (!customer?.verificationMethod) throw wrongCode();
  const via = customer.verificationMethod;

  const verificationHash = await checkCode(customer, code, async (hash, now) => {
    const { count } = await prisma.customer.updateMany({
      where: {
        id: customer.id,
        status: "UNVERIFIED",
        verificationHash: hash,
        verificationAttempts: { lt: MAX_VERIFICATION_ATTEMPTS },
        verificationExpiresAt: { gt: now },
      },
      data: { verificationAttempts: { increment: 1 } },
    });
    return count > 0;
  });

  const now = new Date();
  try {
    // Matching on the code's hash makes sure it's used once, even by two requests at the same time.
    const { count } = await prisma.customer.updateMany({
      where: { id: customer.id, status: "UNVERIFIED", verificationHash },
      data: {
        status: "ACTIVE",
        verifiedAt: now,
        verifiedVia: via,
        [verifiedField(via)]: now,
        verificationHash: null,
        verificationExpiresAt: null,
        verificationAttempts: 0,
      },
    });
    if (count === 0) throw wrongCode();
  } catch (error) {
    // Another account verified the same contact between the sign up and now.
    if (violatedUniqueIndex(error)) throw alreadyExists();
    throw error;
  }

  return prisma.customer.findUniqueOrThrow({ where: { id: customer.id } });
};

// Sends a new code to an unverified customer, by the channel their sign up chose, replacing the old one. Does nothing for
// anyone else, and the caller answers the same either way, so this doesn't reveal which accounts exist. `inBackground`
// doesn't wait for the message, so how long the request takes doesn't reveal it either.
export const sendCustomerCode = async (
  customer: Pick<Customer, "id" | "email" | "phone" | "locale" | "verificationMethod">,
  { inBackground = false } = {},
) => {
  const via = customer.verificationMethod ?? "EMAIL";
  const { code, columns } = newVerificationCode();
  const { count } = await prisma.customer.updateMany({
    where: { id: customer.id, status: "UNVERIFIED" },
    data: { ...columns, verificationMethod: via },
  });
  if (count === 0) return;
  // Never rejects: a failure is logged.
  const sending = deliverVerificationCode(destinationOf(customer, via), code, customer.locale);
  if (!inBackground) await sending;
};

export const resendCustomerCode = async (identifier: string) => {
  const customer = await findPendingSignUp(identifier);
  if (customer) await sendCustomerCode(customer, { inBackground: true });
};
