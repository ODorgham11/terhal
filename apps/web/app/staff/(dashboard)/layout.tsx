import { StaffFrame } from "@/components/staff/StaffShell";
import { serverSession } from "@/lib/session/server";

// Every page behind sign-in, rendered signed in: proxy.ts has already sent anyone without a session to sign in. The
// sign-in, invitation and password reset pages sit outside this group.
export default async function DashboardLayout({ children }: LayoutProps<"/staff">) {
  return <StaffFrame staff={await serverSession("staff")}>{children}</StaffFrame>;
}
