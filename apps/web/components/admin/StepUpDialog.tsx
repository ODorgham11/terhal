"use client";

import type { ReactNode } from "react";
import { CodeStep } from "@/components/auth/CodeStep";
import { Dialog, DialogContent } from "@/components/ui/Dialog";

type StepUpDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  description?: ReactNode;
  submitLabel: string;
  tone?: "primary" | "danger";
  // Rejects with the API's error, which shows above the code; resolves to close the dialog.
  onConfirm: (code: string) => Promise<unknown>;
};

// A yes/no step that also asks for a current authenticator code, as the API does for the actions that matter most
// (deactivating an admin, resetting their two-factor), so a stolen session alone can't do them.
export function StepUpDialog({
  open,
  onOpenChange,
  title,
  description,
  submitLabel,
  tone,
  onConfirm,
}: StepUpDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={title} description={description} className="max-w-md">
        {open && (
          <CodeStep
            submitLabel={submitLabel}
            tone={tone}
            onSubmit={async (code) => {
              await onConfirm(code);
              onOpenChange(false);
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
