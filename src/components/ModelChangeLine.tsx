import type { ModelChangeItem } from "@/services/toolActivity";

/** Where a conversation moved to another model. */
export const ModelChangeLine = ({ from, to }: Pick<ModelChangeItem, "from" | "to">) => {
  // Two providers can offer a model under one name.
  const name = (m: typeof to) => (from.model === to.model ? `${m.provider}: ${m.model}` : m.model);
  const moved = from.provider !== to.provider || from.model !== to.model;
  return (
    <p className="text-muted-foreground m-0 text-center text-xs break-words">
      {moved
        ? `Model changed from ${name(from)} to ${name(to)}`
        : `${to.model} is now ${to.reported}, according to its provider`}
    </p>
  );
};
