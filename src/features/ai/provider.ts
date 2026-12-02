import { AI_WEB_ORIGINS } from "../../app-config.gen";
import { t } from "../../i18n";
import { IN_BROWSER } from "../../platform";
import { type AiProviderKind, loadAiProviderConfig, removeAiProviderConfig, saveAiProviderConfig, type StoredAiProvider } from "../../store/ai-provider";

export type { AiProviderKind } from "../../store/ai-provider";
export class AiProviderError extends Error {}

export const ANTHROPIC_BASE_URL = "https://api.anthropic.com";
export const OPENAI_BASE_URL = "https://api.openai.com/v1";
export const aiWebOrigins = (kind: AiProviderKind) => kind === "anthropic" ? [ANTHROPIC_BASE_URL] : AI_WEB_ORIGINS.filter((origin) => origin !== ANTHROPIC_BASE_URL);

export interface AiProviderSummary {
  kind: AiProviderKind;
  name: string;
  model: string;
  baseUrl: string;
  origin: string;
}

interface Connection {
  kind: AiProviderKind;
  baseUrl: string;
  apiKey: string;
}

export interface AiModel {
  id: string;
  name: string;
}

export function normalizeAiBaseUrl(input: string): string | null {
  const raw = input.trim();
  if (!/^https:\/\//i.test(raw) || /[\s\\?#]/.test(raw)) return null;
  try {
    const url = new URL(raw);
    if (!url.hostname || url.username || url.password || raw.slice(8).split("/")[0].includes("@")) return null;
    return url.origin + (url.pathname.replace(/\/+$/, "") || "/v1");
  } catch {
    return null;
  }
}

export const aiProviderName = (kind: AiProviderKind): string => kind === "anthropic" ? "Anthropic" : t("OpenAI 兼容", "OpenAI-compatible");

function checkWebOrigin(kind: AiProviderKind, baseUrl: string): void {
  if (IN_BROWSER && !aiWebOrigins(kind).includes(new URL(baseUrl).origin)) {
    throw new AiProviderError(t("此网页版没有允许该模型服务地址。请选择设置里列出的来源。", "This web deployment does not allow that model service URL. Choose a source listed in Settings."));
  }
}

export function keepsAiProviderKey(draft: Pick<Connection, "kind" | "baseUrl">, saved: AiProviderSummary | null): boolean {
  return saved?.kind === draft.kind && saved.baseUrl === normalizeAiBaseUrl(draft.baseUrl);
}

async function readConfig(): Promise<StoredAiProvider | null> {
  const saved = await loadAiProviderConfig();
  if (!saved) return null;
  const baseUrl = normalizeAiBaseUrl(saved.baseUrl);
  return baseUrl ? { ...saved, baseUrl } : null;
}

function summarize(saved: StoredAiProvider): AiProviderSummary {
  return { kind: saved.kind, name: aiProviderName(saved.kind), model: saved.model, baseUrl: saved.baseUrl, origin: new URL(saved.baseUrl).origin };
}

export async function readAiProvider(): Promise<AiProviderSummary | null> {
  try {
    const saved = await readConfig();
    return saved && summarize(saved);
  } catch {
    throw new AiProviderError(t("无法读取本机的模型服务配置，请重新打开设置。", "Could not read the local model configuration. Reopen Settings and try again."));
  }
}

async function resolveConnection(draft: Connection): Promise<Connection> {
  const baseUrl = normalizeAiBaseUrl(draft.baseUrl);
  if (!baseUrl) throw new AiProviderError(t("请输入 HTTPS 服务地址，地址里不要带账号、查询参数或片段。", "Enter an HTTPS service URL without credentials, a query, or a fragment."));
  checkWebOrigin(draft.kind, baseUrl);
  const saved = draft.apiKey.trim() ? null : await readConfig().catch(() => null);
  const same = saved?.kind === draft.kind && saved.baseUrl === baseUrl;
  const apiKey = draft.apiKey.trim() || (same ? saved.apiKey : "");
  if (!apiKey || /[^\x21-\x7e]/.test(apiKey)) {
    throw new AiProviderError(t("请输入此服务地址的 API 密钥。", "Enter the API key for this service URL."));
  }
  return { kind: draft.kind, baseUrl, apiKey };
}

function responseError(status: number): Error {
  if (status === 401 || status === 403) return new AiProviderError(t("服务商拒绝了请求，请检查 API 密钥和模型权限。", "The provider denied the request. Check your API key and model access."));
  if (status === 404) return new AiProviderError(t("找不到模型服务接口，请检查服务地址。", "The model endpoint was not found. Check the service URL."));
  if (status === 429) return new AiProviderError(t("达到服务商的请求或用量上限，请稍后重试。", "The provider's request or usage limit was reached. Try again later."));
  return new AiProviderError(t(`模型服务返回错误（${status}），请稍后重试。`, `The model service returned an error (${status}). Try again later.`));
}

async function request(connection: Connection, path: string, body: object | null, signal?: AbortSignal): Promise<unknown> {
  const auth: Record<string, string> = connection.kind === "anthropic"
    ? { "x-api-key": connection.apiKey, "anthropic-version": "2023-06-01", ...(IN_BROWSER && { "anthropic-dangerous-direct-browser-access": "true" }) }
    : { Authorization: `Bearer ${connection.apiKey}` };
  const timeout = AbortSignal.timeout(60_000);
  let response: Response;
  try {
    response = await fetch(connection.baseUrl + path, {
      method: body ? "POST" : "GET",
      headers: { ...auth, ...(body && { "Content-Type": "application/json" }) },
      body: body ? JSON.stringify(body) : undefined,
      redirect: "error",
      credentials: "omit",
      cache: "no-store",
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
  } catch {
    throw new AiProviderError(IN_BROWSER
      ? t("无法连接模型服务。请检查网络、服务地址，以及服务商是否允许此网页跨域访问。", "Could not reach the model service. Check the connection, service URL, and whether the provider allows cross-origin requests from this site.")
      : t("无法连接模型服务，请检查网络和服务地址后重试。", "Could not reach the model service. Check your connection and service URL, then try again."));
  }
  if (!response.ok) throw responseError(response.status);
  try {
    return await response.json();
  } catch {
    throw new AiProviderError(t("模型服务返回了无法读取的结果。", "The model service returned an unreadable response."));
  }
}

export async function listAiModels(draft: Connection, signal?: AbortSignal): Promise<AiModel[]> {
  const connection = await resolveConnection(draft);
  const path = connection.kind === "anthropic" ? "/models?limit=1000" : "/models";
  const result = await request(connection, path, null, signal) as { data?: unknown } | null;
  const models = new Map<string, string>();
  for (const item of Array.isArray(result?.data) ? result.data : []) {
    const id = typeof item?.id === "string" ? item.id.trim() : "";
    if (id && !models.has(id)) models.set(id, typeof item.display_name === "string" ? item.display_name || id : id);
  }
  if (models.size === 0) throw new AiProviderError(t("服务商没有返回可选模型，请检查地址和密钥权限。", "The provider returned no models. Check its URL and your key permissions."));
  return [...models].map(([id, name]) => ({ id, name }));
}

export async function saveAiProvider(draft: Connection & { model: string }): Promise<AiProviderSummary> {
  const connection = await resolveConnection(draft);
  if (!draft.model.trim()) throw new AiProviderError(t("请先选择模型。", "Select a model first."));
  const next = { ...connection, model: draft.model.trim() };
  try {
    await saveAiProviderConfig(next);
  } catch {
    throw new AiProviderError(t("无法保存模型配置，请检查本机存储后重试。", "Could not save the model configuration. Check local storage and try again."));
  }
  return summarize(next);
}

export async function removeAiProvider(): Promise<void> {
  try {
    await removeAiProviderConfig();
  } catch {
    throw new AiProviderError(t("无法移除模型配置，请重试。", "Could not remove the model configuration. Try again."));
  }
}

function editedText(data: unknown, kind: AiProviderKind): string {
  const result = data as {
    choices?: { finish_reason?: string; message?: { content?: unknown } }[];
    stop_reason?: string;
    content?: { type?: string; text?: unknown }[];
  } | null;
  const choice = result?.choices?.[0];
  const content = kind === "anthropic" && Array.isArray(result?.content)
    ? result.content.filter((part) => part?.type === "text" && typeof part.text === "string").map((part) => part.text).join("")
    : choice?.message?.content;
  if (choice?.finish_reason === "length" || result?.stop_reason === "max_tokens") {
    throw new AiProviderError(t("模型输出被截断，请缩小选区后重试。", "The model output was cut short. Select a smaller passage and try again."));
  }
  if (typeof content !== "string" || !content.trim()) {
    throw new AiProviderError(t("模型没有返回可用文本，请重试。", "The model returned no usable text. Try again."));
  }
  return content;
}

export async function generateAiEdit(text: string, instruction: string, signal?: AbortSignal, expected?: AiProviderSummary): Promise<string> {
  const saved = await readConfig().catch(() => null);
  if (!saved) throw new AiProviderError(t("请先配置模型服务商。", "Set up a model provider first."));
  if (expected && (expected.kind !== saved.kind || expected.baseUrl !== saved.baseUrl || expected.model !== saved.model)) {
    throw new AiProviderError(t("模型配置已变更，请重新打开 AI 编辑后再发送。", "The model configuration changed. Reopen AI Edit before sending."));
  }
  checkWebOrigin(saved.kind, saved.baseUrl);
  const messages = [{ role: "user", content: text }];
  const body = saved.kind === "anthropic"
    ? { model: saved.model, system: instruction, messages, max_tokens: 4096 }
    : { model: saved.model, messages: [{ role: "system", content: instruction }, ...messages] };
  const path = saved.kind === "anthropic" ? "/messages" : "/chat/completions";
  return editedText(await request(saved, path, body, signal), saved.kind);
}
