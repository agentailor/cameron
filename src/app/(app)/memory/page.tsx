import { MemoryList } from "@/components/memory/MemoryList";
import { requireOwnerPage } from "@/lib/auth/requireOwner";

export const metadata = { title: "Memory · Cameron AI" };

export default async function MemoryPage() {
  await requireOwnerPage();
  return (
    <div className="bg-muted/40 h-full overflow-y-auto">
      <div className="mx-auto max-w-3xl px-6 py-12">
        <h1 className="text-foreground text-2xl font-semibold">What Cameron remembers</h1>
        <p className="text-muted-foreground mt-2 text-sm leading-relaxed">
          Preferences you told Cameron to keep, or corrections you made. Cameron reads them in every
          conversation. Forget one here and it stops applying from your next message.
        </p>

        <MemoryList />
      </div>
    </div>
  );
}
