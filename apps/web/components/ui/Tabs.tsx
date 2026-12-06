"use client";

import type { ComponentProps, ReactNode } from "react";
import { Tabs as Primitive } from "radix-ui";
import { cn } from "@/lib/cn";

// Radix Tabs: arrow keys move between tabs following the direction (right arrow goes back in Arabic).
//
//   <Tabs defaultValue="active">
//     <TabsList aria-label={t("filter")}>
//       <TabsTrigger value="active">{t("active")}</TabsTrigger>
//       <TabsTrigger value="archived">
//         {t("archived")}
//         <TabCount><FadeText value={archived} /></TabCount>
//       </TabsTrigger>
//     </TabsList>
//     <TabsContent value="active">…</TabsContent>
//     <TabsContent value="archived">…</TabsContent>
//   </Tabs>
export function Tabs({ className, ...props }: ComponentProps<typeof Primitive.Root>) {
  return <Primitive.Root className={cn("flex flex-col gap-4", className)} {...props} />;
}

// Scrolls sideways when the tabs don't fit, never up and down. The line under the tabs is an inset shadow, not a border,
// so the selected tab's underline covers it without reaching past the list (which would make it scroll vertically).
export function TabsList({ className, ...props }: ComponentProps<typeof Primitive.List>) {
  return (
    <Primitive.List
      className={cn(
        "flex gap-1 overflow-x-auto overflow-y-hidden shadow-[inset_0_-1px_0_var(--color-border)]",
        className,
      )}
      {...props}
    />
  );
}

export function TabsTrigger({ className, ...props }: ComponentProps<typeof Primitive.Trigger>) {
  return (
    <Primitive.Trigger
      className={cn(
        "group inline-flex items-center gap-2 border-b-2 border-transparent px-3 py-2 text-sm font-medium whitespace-nowrap text-muted transition-colors outline-none hover:text-foreground focus-visible:text-foreground data-[state=active]:border-primary data-[state=active]:text-primary",
        className,
      )}
      {...props}
    />
  );
}

// A tab's count, in a pill that stands out from the page: gray on a tab, maroon on the selected one, like its underline.
export function TabCount({ children }: { children: ReactNode }) {
  return (
    <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-input px-1.5 text-xs leading-none font-medium text-foreground tabular-nums transition-colors group-data-[state=active]:bg-primary group-data-[state=active]:text-primary-foreground">
      {children}
    </span>
  );
}

export function TabsContent({ className, ...props }: ComponentProps<typeof Primitive.Content>) {
  return <Primitive.Content className={cn("focus-visible:outline-none", className)} {...props} />;
}
