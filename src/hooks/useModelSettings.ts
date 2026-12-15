import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  clearDocumentModel,
  fetchAgentConfig,
  saveDocumentModel,
  saveModelSettings,
  type ModelSettingsInput,
} from "@/services/chatService";

const QUERY_KEY = ["model-settings"];

export function useModelSettings() {
  const queryClient = useQueryClient();

  const query = useQuery({
    queryKey: QUERY_KEY,
    queryFn: fetchAgentConfig,
    staleTime: 30000,
    refetchOnWindowFocus: false,
  });

  const mutation = useMutation({
    mutationFn: (input: ModelSettingsInput) => saveModelSettings(input),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: QUERY_KEY }),
  });

  // null = back to the default (the .env variables, else the chat model).
  const documentMutation = useMutation({
    mutationFn: (input: ModelSettingsInput | null) =>
      input ? saveDocumentModel(input) : clearDocumentModel(),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: QUERY_KEY }),
  });

  return {
    settings: query.data,
    saveDocumentModel: documentMutation.mutateAsync,
    isSavingDocumentModel: documentMutation.isPending,
    documentModelError:
      documentMutation.error instanceof Error ? documentMutation.error.message : null,
    isLoading: query.isLoading,
    save: mutation.mutateAsync,
    isSaving: mutation.isPending,
    saveError: mutation.error instanceof Error ? mutation.error.message : null,
  };
}
