import type { Locale } from "@terhal/contracts";

// Every WhatsApp message template the app sends, as it's submitted to Meta for approval (scripts/whatsapp-templates.ts)
// and as the app fills it in. WhatsApp only lets a business start a conversation with an approved template, so the
// wording lives here and the app supplies the named {{parameters}}, each one line of text.
//
// Meta's rules the wording keeps to: a body can't start or end with a parameter, two parameters always have words
// between them, and utility templates carry no promotion. The brand is a parameter, so one template serves Terhal and
// every brand; the number it's sent from (the brand's own, or Terhal's) gives the sender's name.

export type TemplateCategory = "UTILITY" | "AUTHENTICATION";

export interface UtilityTemplate {
  name: string;
  category: "UTILITY";
  body: Record<Locale, string>;
  // A value for each parameter, which Meta's review needs.
  examples: Record<Locale, Record<string, string>>;
}

export interface AuthenticationTemplate {
  name: string;
  category: "AUTHENTICATION";
  // Meta writes the body itself ("<code> is your verification code") and adds a copy code button.
  codeExpiresInMinutes: number;
}

export type TemplateDefinition = UtilityTemplate | AuthenticationTemplate;

export const templateLanguages: Record<Locale, string> = { en: "en", ar: "ar" };

// --- Example values, for Meta's review ---

const tripExamples: Record<Locale, Record<string, string>> = {
  en: {
    name: "Mona",
    brand: "Terhal",
    code: "TRH-7K2P9Q",
    pickup: "Cairo International Airport",
    dropoff: "Four Seasons Hotel Alexandria",
    time: "Friday, 4 December 2026 at 9:30 am",
    link: "https://terhal.co/trips/cmabc123def456",
    price: "EGP 1,850",
    assignment: "Ahmed (+20 100 123 4567), Toyota Corolla, white, plate ABC 123",
    reason: "no vehicle was available",
    client: "Mona Hassan",
  },
  ar: {
    name: "منى",
    brand: "ترحال",
    code: "TRH-7K2P9Q",
    pickup: "مطار القاهرة الدولي",
    dropoff: "فندق فورسيزونز الإسكندرية",
    time: "الجمعة، ٤ ديسمبر ٢٠٢٦ في ٩:٣٠ ص",
    link: "https://terhal.co/trips/cmabc123def456",
    price: "١٬٨٥٠ جنيه",
    assignment: "أحمد (+20 100 123 4567)، تويوتا كورولا، أبيض، رقم اللوحة ABC 123",
    reason: "لم تتوفر سيارة",
    client: "منى حسن",
  },
};

const parameters = (body: string) =>
  [...body.matchAll(/\{\{(\w+)\}\}/g)].flatMap((match) => (match[1] ? [match[1]] : []));

// The examples a body uses, so each template lists exactly its own.
const utility = (name: string, body: Record<Locale, string>): UtilityTemplate => ({
  name,
  category: "UTILITY",
  body,
  examples: {
    en: Object.fromEntries(parameters(body.en).map((key) => [key, tripExamples.en[key] ?? key])),
    ar: Object.fromEntries(parameters(body.ar).map((key) => [key, tripExamples.ar[key] ?? key])),
  },
});

export const templateParameters = parameters;

// --- Verification codes ---

export const VERIFICATION_CODE: AuthenticationTemplate = {
  name: "terhal_verification_code",
  category: "AUTHENTICATION",
  codeExpiresInMinutes: 10,
};

// --- To the booker (a customer or a guest with a verified phone) ---

export const BOOKING_RECEIVED = utility("booking_received", {
  en: "Hi {{name}}, this is {{brand}}. We received your booking {{code}} from {{pickup}} to {{dropoff}} on {{time}}.\n\nWe'll message you when it's confirmed, or sooner if it needs a price for you to accept.\n\nTrip details: {{link}}\n\nThank you for booking with us.",
  ar: "مرحبًا {{name}}، معك {{brand}}. استلمنا حجزك {{code}} من {{pickup}} إلى {{dropoff}} يوم {{time}}.\n\nسنراسلك عند تأكيد الرحلة، أو قبل ذلك إن احتاجت سعرًا لتوافق عليه.\n\nتفاصيل الرحلة: {{link}}\n\nشكرًا لحجزك معنا.",
});

export const BOOKED_BY_STAFF = utility("booked_by_staff", {
  en: "Hi {{name}}, this is {{brand}}. Our team booked trip {{code}} for you from {{pickup}} to {{dropoff}} on {{time}}.\n\nWe'll message you once it's confirmed.\n\nTrip details: {{link}}\n\nThank you for travelling with us.",
  ar: "مرحبًا {{name}}، معك {{brand}}. حجز لك فريقنا الرحلة {{code}} من {{pickup}} إلى {{dropoff}} يوم {{time}}.\n\nسنراسلك فور تأكيدها.\n\nتفاصيل الرحلة: {{link}}\n\nشكرًا لسفرك معنا.",
});

export const TRIP_CONFIRMED = utility("trip_confirmed", {
  en: "Hi {{name}}, this is {{brand}}. Your trip {{code}} from {{pickup}} to {{dropoff}} on {{time}} is confirmed.\n\nYour driver and car: {{assignment}}\n\nTrip details: {{link}}\n\nSee you soon.",
  ar: "مرحبًا {{name}}، معك {{brand}}. تم تأكيد رحلتك {{code}} من {{pickup}} إلى {{dropoff}} يوم {{time}}.\n\nالسائق والسيارة المخصصان لرحلتك: {{assignment}}\n\nيمكنك متابعة تفاصيل الرحلة من هنا: {{link}}\n\nإن احتجت إلى أي تعديل، تواصل معنا. نراك قريبًا.",
});

export const DRIVER_ASSIGNED = utility("driver_assigned", {
  en: "Hi {{name}}, this is {{brand}}. Here are the details for your trip {{code}} on {{time}}.\n\nYour driver and car: {{assignment}}\n\nTrip details: {{link}}\n\nHave a good trip.",
  ar: "مرحبًا {{name}}، معك {{brand}}. هذه بيانات رحلتك {{code}} يوم {{time}}.\n\nالسائق والسيارة: {{assignment}}\n\nتفاصيل الرحلة: {{link}}\n\nرحلة سعيدة.",
});

export const TRIP_REMINDER = utility("trip_reminder", {
  en: "Hi {{name}}, this is {{brand}}. A reminder of your trip {{code}} from {{pickup}} to {{dropoff}} on {{time}}.\n\nYour driver and car: {{assignment}}\n\nTrip details: {{link}}\n\nSee you tomorrow.",
  ar: "مرحبًا {{name}}، معك {{brand}}. نذكّرك برحلتك {{code}} من {{pickup}} إلى {{dropoff}} يوم {{time}}.\n\nالسائق والسيارة المخصصان لرحلتك: {{assignment}}\n\nيمكنك متابعة تفاصيل الرحلة من هنا: {{link}}\n\nإن احتجت إلى أي تعديل، تواصل معنا. نراك غدًا.",
});

export const PRICE_PROPOSED = utility("price_proposed", {
  en: "Hi {{name}}, this is {{brand}}. We've priced your trip {{code}} from {{pickup}} to {{dropoff}} on {{time}} at {{price}}.\n\nAccept it on the trip's page to go ahead: {{link}}\n\nThank you for booking with us.",
  ar: "مرحبًا {{name}}، معك {{brand}}. حددنا سعر رحلتك {{code}} من {{pickup}} إلى {{dropoff}} يوم {{time}} بمبلغ {{price}}.\n\nوافق عليه من صفحة الرحلة لنكمل الحجز: {{link}}\n\nشكرًا لحجزك معنا.",
});

export const PRICE_REMINDER = utility("price_reminder", {
  en: "Hi {{name}}, this is {{brand}}. The price of {{price}} for your trip {{code}} on {{time}} is still waiting for you to accept it.\n\nWithout an answer, the trip is cancelled at its pickup time. Answer here: {{link}}\n\nThank you.",
  ar: "مرحبًا {{name}}، معك {{brand}}. ما زال سعر {{price}} لرحلتك {{code}} يوم {{time}} في انتظار موافقتك.\n\nإن لم توافق عليه، تُلغى الرحلة في موعد انطلاقها. أجب من هنا: {{link}}\n\nشكرًا لك.",
});

export const TRIP_CANCELLED = utility("trip_cancelled", {
  en: "Hi {{name}}, this is {{brand}}. Your trip {{code}} from {{pickup}} to {{dropoff}} on {{time}} was cancelled.\n\nReason: {{reason}}.\n\nContact us if you have any questions.",
  ar: "مرحبًا {{name}}، معك {{brand}}. تم إلغاء رحلتك {{code}} من {{pickup}} إلى {{dropoff}} يوم {{time}}.\n\nالسبب: {{reason}}.\n\nتواصل معنا إن كان لديك أي استفسار.",
});

export const CANCELLATION_RECEIPT = utility("cancellation_receipt", {
  en: "Hi {{name}}, this is {{brand}}. As you asked, your trip {{code}} from {{pickup}} to {{dropoff}} on {{time}} is cancelled.\n\nWe hope to see you on another trip.",
  ar: "مرحبًا {{name}}، معك {{brand}}. بناءً على طلبك، تم إلغاء رحلتك {{code}} من {{pickup}} إلى {{dropoff}} يوم {{time}}.\n\nنتمنى أن نراك في رحلة قادمة.",
});

export const TRIP_COMPLETED = utility("trip_completed", {
  en: "Hi {{name}}, this is {{brand}}. Your trip {{code}} is now complete and closed on our side.\n\nIf anything about this trip needs our attention, contact us and mention its code.",
  ar: "مرحبًا {{name}}، معك {{brand}}. اكتملت رحلتك {{code}} وتم إغلاقها لدينا.\n\nإن احتاج أي شيء في هذه الرحلة إلى متابعة منا، تواصل معنا واذكر رمزها.",
});

// --- To staff who run trips and have a phone on file, from Terhal's number ---

const staffFooter = {
  en: "You get these because you run trips at Terhal.",
  ar: "تصلك هذه الرسائل لأنك تدير الرحلات في ترحال.",
};

export const STAFF_NEW_BOOKING = utility("staff_new_booking", {
  en: `New booking {{code}} under {{brand}}: {{client}}, from {{pickup}} to {{dropoff}} on {{time}}.\n\nOpen it in the dashboard: {{link}}\n\n${staffFooter.en}`,
  ar: `حجز جديد {{code}} باسم {{brand}}: {{client}}، من {{pickup}} إلى {{dropoff}} يوم {{time}}.\n\nافتحه في لوحة التحكم: {{link}}\n\n${staffFooter.ar}`,
});

export const STAFF_PRICE_REQUESTED = utility("staff_price_requested", {
  en: `Trip {{code}} under {{brand}} needs a price: {{client}}, from {{pickup}} to {{dropoff}} on {{time}}.\n\nPrice it in the dashboard: {{link}}\n\n${staffFooter.en}`,
  ar: `الرحلة {{code}} باسم {{brand}} تحتاج إلى سعر: {{client}}، من {{pickup}} إلى {{dropoff}} يوم {{time}}.\n\nحدد سعرها في لوحة التحكم: {{link}}\n\n${staffFooter.ar}`,
});

export const STAFF_TRIP_CANCELLED = utility("staff_trip_cancelled", {
  en: `Trip {{code}} under {{brand}} has been cancelled ({{reason}}). The passenger was {{client}}, travelling from {{pickup}} to {{dropoff}} on {{time}}.\n\nSee the trip's details in the dashboard: {{link}}\n\n${staffFooter.en}`,
  ar: `تم إلغاء الرحلة {{code}} باسم {{brand}} ({{reason}}). الراكب هو {{client}}، والرحلة من {{pickup}} إلى {{dropoff}} يوم {{time}}.\n\nاطّلع على تفاصيل الرحلة في لوحة التحكم: {{link}}\n\n${staffFooter.ar}`,
});

export const STAFF_TRIP_UNASSIGNED = utility("staff_trip_unassigned", {
  en: `Trip {{code}} under {{brand}} picks up on {{time}} and has no driver yet: {{client}}, from {{pickup}} to {{dropoff}}.\n\nAssign a driver and a vehicle, or an office: {{link}}\n\n${staffFooter.en}`,
  ar: `الرحلة {{code}} باسم {{brand}} تنطلق يوم {{time}} وليس لها سائق بعد: {{client}}، من {{pickup}} إلى {{dropoff}}.\n\nعيّن سائقًا وسيارة أو مكتبًا: {{link}}\n\n${staffFooter.ar}`,
});

// --- To the trip's driver, from the brand's number ---

export const DRIVER_REPORT_LINK = utility("driver_report_link", {
  en: "Hi {{name}}, this is {{brand}}. Here's the report link for trip {{code}} on {{time}}: {{link}}\n\nOpen it to start and end the trip, then send the report.",
  ar: "مرحبًا {{name}}، معك {{brand}}. هذا رابط تقرير الرحلة {{code}} يوم {{time}}: {{link}}\n\nافتحه لبدء الرحلة وإنهائها ثم إرسال التقرير.",
});

export const whatsappTemplates: TemplateDefinition[] = [
  VERIFICATION_CODE,
  BOOKING_RECEIVED,
  BOOKED_BY_STAFF,
  TRIP_CONFIRMED,
  DRIVER_ASSIGNED,
  TRIP_REMINDER,
  PRICE_PROPOSED,
  PRICE_REMINDER,
  TRIP_CANCELLED,
  CANCELLATION_RECEIPT,
  TRIP_COMPLETED,
  STAFF_NEW_BOOKING,
  STAFF_PRICE_REQUESTED,
  STAFF_TRIP_CANCELLED,
  STAFF_TRIP_UNASSIGNED,
  DRIVER_REPORT_LINK,
];
