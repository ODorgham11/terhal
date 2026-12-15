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
