"use client";

import { useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { IconChevronDown, IconLogout, IconMenu2, IconTicket, IconUser } from "@tabler/icons-react";
import logo from "@/assets/logo.png";
import { LocaleSwitcher } from "@/components/LocaleSwitcher";
import { useBooker } from "@/components/session/RequireSession";
import { Button } from "@/components/ui/Button";
import { Drawer, DrawerContent } from "@/components/ui/Drawer";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/DropdownMenu";
import { siteRoutes } from "@/lib/session/routes";
import { useSignOut } from "@/lib/session/useSignOut";

// The home page's sections, which the navigation jumps to from any page.
const sections = [
  { key: "services", href: "/#services" },
  { key: "fleet", href: "/#classes" },
  { key: "companies", href: "/#companies" },
  { key: "help", href: "/#help" },
] as const;

export function SiteLogo({ className = "h-8 w-30" }: { className?: string }) {
  const t = useTranslations("site");
  return (
    <Link
      href={siteRoutes.home}
      className="shrink-0 rounded-md focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
    >
      <Image src={logo} alt={t("title")} priority className={`object-contain ${className}`} />
    </Link>
  );
}

const initials = (first: string, last: string) =>
  `${first.charAt(0)}${last.charAt(0)}`.toUpperCase();

// Who's signed in, as a menu: their trips, their account (customers only) and signing out.
function AccountMenu() {
  const t = useTranslations("site.header");
  const booker = useBooker();
  const signOutCustomer = useSignOut("customer");
  const signOutGuest = useSignOut("guest");

  if (booker.status !== "signed-in") {
    return (
      <Button asChild size="md">
        <Link href={siteRoutes.signIn}>{t("signIn")}</Link>
      </Button>
    );
  }

  const { kind, user } = booker.user;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className="flex h-9 items-center gap-2 rounded-full border border-border bg-surface ps-1 pe-2.5 text-sm font-medium text-foreground transition-colors hover:bg-hover focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <span className="flex size-7 items-center justify-center rounded-full bg-primary text-[11px] font-semibold text-primary-foreground">
            {initials(user.firstName, user.lastName)}
          </span>
          <span className="max-w-28 truncate">{user.firstName}</span>
          <IconChevronDown aria-hidden className="size-3.5 text-muted" stroke={2} />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuItem asChild>
          <Link href={siteRoutes.trips}>
            <IconTicket aria-hidden stroke={1.75} />
            {t("myTrips")}
          </Link>
        </DropdownMenuItem>
        {kind === "customer" && (
          <DropdownMenuItem asChild>
            <Link href={siteRoutes.account}>
              <IconUser aria-hidden stroke={1.75} />
              {t("account")}
            </Link>
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onSelect={() => void (kind === "customer" ? signOutCustomer() : signOutGuest())}
        >
          <IconLogout aria-hidden stroke={1.75} />
          {t("signOut")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// The site's top bar, full width and flush to the top: the logo, the home page's sections, the language, my trips and
// signing in. On a phone the sections and the language fold into a menu.
export function SiteHeader() {
  const t = useTranslations("site.header");
  const [menu, setMenu] = useState(false);

  return (
    <header className="sticky top-0 z-40 border-b border-border bg-background/95 backdrop-blur">
      <div className="mx-auto flex h-16 w-full max-w-7xl items-center justify-between gap-6 px-5 md:h-18 md:px-10 xl:px-20">
        <SiteLogo />
        <nav aria-label={t("sections")} className="hidden items-center gap-9 lg:flex">
          {sections.map((section) => (
            <Link
              key={section.key}
              href={section.href}
              className="rounded-sm text-sm font-medium text-foreground transition-colors hover:text-primary focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              {t(section.key)}
            </Link>
          ))}
        </nav>
        <div className="flex items-center gap-2">
          <LocaleSwitcher className="hidden text-muted md:inline-flex" />
          <span aria-hidden className="hidden h-5 w-px bg-input md:block" />
          <Button asChild variant="ghost" className="hidden md:inline-flex">
            <Link href={siteRoutes.trips}>{t("myTrips")}</Link>
          </Button>
          <AccountMenu />
          <Button
            variant="ghost"
            size="icon"
            className="lg:hidden"
            aria-label={t("menu")}
            onClick={() => setMenu(true)}
          >
            <IconMenu2 aria-hidden className="size-5.5" stroke={1.75} />
          </Button>
        </div>
      </div>
      <Drawer open={menu} onOpenChange={setMenu}>
        <DrawerContent title={t("menu")}>
          <nav aria-label={t("sections")} className="flex flex-col">
            {[...sections, { key: "myTrips", href: siteRoutes.trips } as const].map((section) => (
              <Link
                key={section.key}
                href={section.href}
                onClick={() => setMenu(false)}
                className="border-b border-border py-3.5 text-base font-medium text-foreground"
              >
                {t(section.key)}
              </Link>
            ))}
          </nav>
          <LocaleSwitcher className="mt-4 self-start px-0" />
        </DrawerContent>
      </Drawer>
    </header>
  );
}
