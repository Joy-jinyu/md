import { Storage } from "nsh";

export const AI_PROVIDER_KEY = "md.ai-provider";
export type AiProviderKind = "anthropic" | "openai";

export interface StoredAiProvider {
  kind: AiProviderKind;
  baseUrl: string;
  apiKey: string;
  model: string;
}

export async function loadAiProviderConfig(): Promise<StoredAiProvider | null> {
  const text = await Storage.getItem(AI_PROVIDER_KEY);
  if (!text) return null;
  const value = JSON.parse(text) as Partial<StoredAiProvider> | null;
  if (
    !value ||
    (value.kind !== "anthropic" && value.kind !== "openai") ||
    typeof value.baseUrl !== "string" ||
    typeof value.apiKey !== "string" || !value.apiKey ||
    typeof value.model !== "string" || !value.model
  ) return null;
  return { kind: value.kind, baseUrl: value.baseUrl, apiKey: value.apiKey, model: value.model };
}

export const saveAiProviderConfig = (config: StoredAiProvider): Promise<void> => Storage.setItem(AI_PROVIDER_KEY, JSON.stringify(config));
export const removeAiProviderConfig = (): Promise<void> => Storage.removeItem(AI_PROVIDER_KEY);
