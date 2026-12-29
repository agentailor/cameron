import { modelNames, sameModel } from "@/lib/agent/modelMark";
import type { ModelChangeItem } from "@/services/toolActivity";

/** Where a conversation moved to another model. */
export const ModelChangeLine = ({ from, to }: Pick<ModelChangeItem, "from" | "to">) => {
  const [was, is] = modelNames([from, to]);
  return (
    <p className="text-muted-foreground m-0 text-center text-xs break-words">
      {sameModel(from, to)
        ? `${to.model} is now ${to.reported}, according to its provider`
        : `Model changed from ${was} to ${is}`}
    </p>
  );
};
