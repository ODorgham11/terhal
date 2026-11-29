import type ar from "./ar.json";
import type en from "./en.json";

// Fails the type check when one language has a message the other doesn't. Messages are typed from en.json
// (global.d.ts), so a key missing from ar.json would otherwise only show up as a raw key on an Arabic page.
// The admin panel is English only (i18n/locales.ts), so its messages exist in en.json alone.
type Keys<T> = T extends string ? string : { [K in keyof T]: Keys<T[K]> };
type Bilingual = Omit<typeof en, "admin">;

export type ArabicHasEveryEnglishKey = Keys<Bilingual> extends Keys<typeof ar> ? true : never;
export type EnglishHasEveryArabicKey = Keys<typeof ar> extends Keys<Bilingual> ? true : never;

export const messagesMatch: [ArabicHasEveryEnglishKey, EnglishHasEveryArabicKey] = [true, true];
