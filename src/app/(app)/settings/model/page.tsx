import { DocumentModelForm } from "@/components/settings/DocumentModelForm";
import { ModelSettingsForm } from "@/components/settings/ModelSettingsForm";
import { SettingsSection } from "@/components/settings/SettingsSection";
import { Panel, panelBlock } from "@/components/ui/panel";
import { requireOwnerPage } from "@/lib/auth/requireOwner";

export default async function ModelPage() {
  await requireOwnerPage();
  return (
    <SettingsSection
      id="model"
      summary="The model Cameron runs on, for chat, tasks and email, and the one that reads your documents. Pick them here, and keep the API keys in your own environment."
    >
      <Panel id="model" label="In use">
        <div className={panelBlock}>
          <ModelSettingsForm />
        </div>
      </Panel>
      <Panel id="reading-documents" label="Reading documents · optional">
        <div className={panelBlock}>
          <DocumentModelForm />
        </div>
      </Panel>
      <Panel id="provider-sees" label="What your provider sees">
        <p
          className={`${panelBlock} text-muted-foreground max-w-prose text-[13px] leading-relaxed`}
        >
          Your data is stored on your own server. To answer, Cameron sends the model your messages,
          the results of the queries it runs, and the documents it reads. With a hosted provider,
          those leave your server; with a local model, nothing does. With a separate model for
          reading documents, your documents go to that model&apos;s provider instead.
        </p>
      </Panel>
    </SettingsSection>
  );
}
