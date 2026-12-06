import { AppShell } from "@/components/shell/AppShell";
import { requireOwnerPage } from "@/lib/auth/requireOwner";

// Reads the session on every request, so no page under it is prerendered.
export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  await requireOwnerPage();
  return <AppShell>{children}</AppShell>;
}
