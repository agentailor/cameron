import { SettingsNav } from "@/components/settings/SettingsNav";
import { requireOwnerPage } from "@/lib/auth/requireOwner";
import { readSettingsTags } from "@/lib/settings/tags";

export const metadata = { title: "Settings · Cameron AI" };

export default async function SettingsLayout({ children }: { children: React.ReactNode }) {
  await requireOwnerPage();
  const tags = await readSettingsTags();
  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto flex w-full max-w-[1040px] items-start gap-10 px-4 pt-7 pb-10 max-[759px]:flex-col max-[759px]:items-stretch max-[759px]:gap-6 md:px-8">
        <aside className="w-48 shrink-0 max-[759px]:w-full min-[760px]:sticky min-[760px]:top-7">
          <SettingsNav initialTags={tags} />
        </aside>
        <main className="min-w-0 flex-1">{children}</main>
      </div>
    </div>
  );
}
