import { vi } from "vitest";
import { sendWhatsAppCode } from "../../src/platform/whatsapp/whatsapp";

// Reads the WhatsApp codes the app sent. A test file that uses these must replace the WhatsApp module first, so nothing
// is sent:
//   vi.mock("../../../src/platform/whatsapp/whatsapp", () => ({ sendWhatsAppCode: vi.fn(() => Promise.resolve()) }));

export const whatsAppCodesTo = (phone: string) =>
  vi
    .mocked(sendWhatsAppCode)
    .mock.calls.filter(([to]) => to === phone)
    .map(([, code]) => code);

// The code in the latest WhatsApp message to this phone.
export const lastWhatsAppCodeTo = (phone: string) => {
  const code = whatsAppCodesTo(phone).at(-1);
  if (!code) throw new Error(`No WhatsApp code was sent to ${phone}.`);
  return code;
};
