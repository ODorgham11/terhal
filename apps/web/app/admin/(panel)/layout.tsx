import { AdminFrame } from "@/components/admin/AdminFrame";
import { serverSession } from "@/lib/session/server";

// Every page behind sign-in, rendered signed in: proxy.ts has already sent anyone without a session to sign in.
export default async function PanelLayout({ children }: LayoutProps<"/admin">) {
  return <AdminFrame admin={await serverSession("admin")}>{children}</AdminFrame>;
}
