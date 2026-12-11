import { SiteFooter } from "@/components/site/SiteFooter";
import { SiteHeader } from "@/components/site/SiteHeader";

// The customer site's frame for its marketing and signed-in pages: the top bar, the page, the footer. The booking
// wizard (book/), the sign-in pages ((auth)/) and the driver report (report/) have frames of their own.
export default function HomeLayout({ children }: LayoutProps<"/site">) {
  return (
    <div className="flex min-h-dvh flex-col">
      <SiteHeader />
      <div className="flex flex-1 flex-col">{children}</div>
      <SiteFooter />
    </div>
  );
}
