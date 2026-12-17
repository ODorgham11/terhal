// How customers reach Terhal, shown in the site's footer, its WhatsApp buttons and the trip page.
// The phone and WhatsApp number are the owner's (Khaled); the email is still a placeholder until a terhal.co mailbox
// exists. Change them here only.
export const contact = {
  phone: "+201055754577",
  whatsapp: "+201055754577",
  email: "hello@terhal.co",
} as const;

// "+20 3 555 0199": a stored number grouped for reading. Kept left to right on Arabic pages by the caller (dir="ltr").
export const displayPhone = (phone: string) =>
  phone
    .replace(/^\+20(\d)(\d{3})(\d{4})$/, "+20 $1 $2 $3")
    .replace(/^\+20(1\d)(\d)(\d{3})(\d{4})$/, "+20 $1$2 $3 $4");

// Who legally runs Terhal: the sole proprietorship on the tax card. Meta's business verification looks for this exact
// name on terhal.co, so it stays character for character the same as the Meta business portfolio's name.
export const operator = {
  legalName: "خالد ذكي محمد جلال",
  streetAddress: "شارع ٢٧٧ من شارع زكي رجب، سموحة",
  addressLocality: "الإسكندرية",
  postalCode: "21648",
  addressCountry: "EG",
} as const;
