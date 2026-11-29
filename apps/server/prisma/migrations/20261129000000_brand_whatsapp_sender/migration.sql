-- The Meta phone number a brand's WhatsApp messages are sent from; null sends them from Terhal's.
ALTER TABLE "Brand" ADD COLUMN "whatsappPhoneNumberId" TEXT;

ALTER TABLE "Brand" ADD CONSTRAINT "Brand_whatsapp_sender"
    CHECK ("whatsappPhoneNumberId" ~ '^[0-9]{5,20}$');
