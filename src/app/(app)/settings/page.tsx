import { ModelSettingsForm } from "@/components/settings/ModelSettingsForm";
import { requireOwnerPage } from "@/lib/auth/requireOwner";

export const metadata = { title: "Settings · Cameron AI" };

export default async function SettingsPage() {
  await requireOwnerPage();
  return (
    <div className="bg-muted/40 h-full overflow-y-auto">
      <div className="mx-auto max-w-3xl px-6 py-12">
        <h1 className="text-foreground text-2xl font-semibold">Settings</h1>
        <p className="text-muted-foreground mt-2 text-sm leading-relaxed">
          Cameron runs on the model you choose. Nothing is assumed — pick a provider and a model
          here, and keep the API key in your own environment.
        </p>

        <section className="mt-10">
          <h2 className="text-muted-foreground text-xs font-semibold tracking-wide uppercase">
            Model
          </h2>
          <div className="border-border mt-3 rounded-lg border bg-white p-4">
            <ModelSettingsForm />
          </div>
        </section>
      </div>
    </div>
  );
}
