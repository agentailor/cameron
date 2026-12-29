import type { ModelMark } from "@/types/model";

/** A model's name as the owner set it; what its provider calls it on hover, when that differs. */
export function ModelName({ model }: { model: ModelMark }) {
  const { reported } = model;
  return (
    <span
      className="break-words"
      title={
        reported && reported !== model.model ? `Reported by the provider as ${reported}` : undefined
      }
    >
      {model.model}
    </span>
  );
}
