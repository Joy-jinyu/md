import { effect, type JSX, signal, Text, View } from "nsh";
import { Input, Select } from "nsh/base";
import { t } from "../../i18n";
import { IN_BROWSER } from "../../platform";
import { Button } from "../../ui/button";
import { openAiGuide } from "../ai/guide-state";
import {
  aiProviderName, aiWebOrigins, type AiModel, type AiProviderKind, type AiProviderSummary, ANTHROPIC_BASE_URL,
  keepsAiProviderKey, listAiModels, OPENAI_BASE_URL, readAiProvider, removeAiProvider, saveAiProvider,
} from "../ai/provider";
import { Block, Callout, Group, Prose, Row, Segmented } from "./parts";

const INPUT = "h-8 w-full max-w-[480px] rounded-(--radius-sm) border border-input bg-background px-2 text-[13px] text-foreground placeholder:text-faint focus:border-primary";

function Label(props: { title: string; children: JSX.Element }) {
  return <View class="gap-1"><Text class="text-xs font-medium text-foreground">{props.title}</Text>{props.children}</View>;
}

interface Draft {
  kind: AiProviderKind;
  baseUrl: string;
  apiKey: string;
  model: string;
}

type Notice = { text: string; error: boolean };
type Busy = "initial" | "models" | "save" | "remove" | null;

function providerForm() {
  const saved = signal<AiProviderSummary | null>(null);
  const draft = signal<Draft>({ kind: "anthropic", baseUrl: ANTHROPIC_BASE_URL, apiKey: "", model: "" });
  const models = signal<AiModel[]>([]);
  const notice = signal<Notice | null>(null);
  const busy = signal<Busy>("initial");
  const removing = signal(false);
  let listing: AbortController | null = null;
  let disposed = false;

  function show(next: AiProviderSummary | null) {
    saved.set(next);
    draft.set({ kind: next?.kind ?? "anthropic", baseUrl: next?.baseUrl ?? ANTHROPIC_BASE_URL, model: next?.model ?? "", apiKey: "" });
    models.set(next ? [{ id: next.model, name: next.model }] : []);
  }

  const report = (text: string, error = false) => notice.set({ text, error });
  const problem = (error: unknown) => report(error instanceof Error ? error.message : t("模型配置操作失败，请重试。", "The model settings operation failed. Try again."), true);

  effect(() => {
    void readAiProvider().then((config) => !disposed && show(config), (error) => !disposed && problem(error)).finally(() => !disposed && busy.set(null));
    return () => {
      disposed = true;
      listing?.abort();
    };
  });

  function connection(fields: Partial<Draft>) {
    if (busy() === "save" || busy() === "remove") return;
    listing?.abort();
    listing = null;
    busy.set(null);
    draft.update((current) => ({ ...current, ...fields, model: "" }));
    models.set([]);
    removing.set(false);
    notice.set(null);
  }

  function choose(kind: AiProviderKind) {
    if (kind !== draft().kind) connection({ kind, baseUrl: kind === "anthropic" ? ANTHROPIC_BASE_URL : IN_BROWSER ? OPENAI_BASE_URL : "", apiKey: "" });
  }

  async function fetchModels() {
    if (busy()) return;
    const controller = new AbortController();
    listing = controller;
    busy.set("models");
    notice.set(null);
    try {
      const available = await listAiModels(draft(), controller.signal);
      if (listing !== controller || disposed) return;
      models.set(available);
      if (!available.some((model) => model.id === draft().model)) draft.update((current) => ({ ...current, model: "" }));
      report(t(`找到 ${available.length} 个可用模型`, available.length === 1 ? "1 model available" : `${available.length} models available`));
    } catch (error) {
      if (listing === controller && !disposed) problem(error);
    } finally {
      if (listing === controller && !disposed) {
        listing = null;
        busy.set(null);
      }
    }
  }

  async function save() {
    if (busy()) return;
    const current = draft();
    busy.set("save");
    notice.set(null);
    try {
      const next = await saveAiProvider(current);
      if (disposed) return;
      saved.set(next);
      draft.set({ ...current, baseUrl: next.baseUrl, apiKey: "" });
      report(t("已保存设置。", "Settings saved."));
    } catch (error) {
      if (!disposed) problem(error);
    } finally {
      if (!disposed) busy.set(null);
    }
  }

  async function remove() {
    if (busy()) return;
    busy.set("remove");
    notice.set(null);
    try {
      await removeAiProvider();
      if (disposed) return;
      show(null);
      removing.set(false);
      report(t("已移除配置。", "Configuration removed."));
    } catch (error) {
      if (!disposed) problem(error);
    } finally {
      if (!disposed) busy.set(null);
    }
  }

  return { saved, draft, models, notice, busy, removing, connection, choose, fetchModels, save, remove };
}

function ModelPicker(props: { form: ReturnType<typeof providerForm> }) {
  const { draft, models, busy } = props.form;
  const label = () => t("模型", "Model");
  const help = () => models().length ? t("选择模型", "Choose a model") : t("先获取模型", "Get models first");
  const chosen = () => models().find((model) => model.id === draft().model)?.name;
  return (
    <Label title={label()}>
      <Select
        testID="ai-provider-model"
        accessibilityLabel={label()}
        items={models().map(({ id, name }) => ({ value: id, title: name }))}
        value={draft().model || null}
        onChange={({ value }) => draft.update((current) => ({ ...current, model: value ?? "" }))}
        disabled={!models().length || !!busy()}
        searchable={models().length > 8}
        searchPlaceholder={t("搜索模型", "Search models")}
        popupClass="rounded-(--radius) border border-border bg-popover p-1 shadow-md"
        listClass="max-h-72"
        itemClass="rounded-(--radius-sm) px-3 py-2 text-[13px] text-foreground focus:bg-hover selected:font-medium"
        searchClass={INPUT}
        trigger={
          <View class={`${INPUT} flex-row items-center gap-2`}>
            <Text class="flex-1 text-[13px] text-muted-foreground">{chosen() ?? help()}</Text>
            <Text class="text-xs text-muted-foreground">▾</Text>
          </View>
        }
      />
    </Label>
  );
}

function ConnectionFields(props: { form: ReturnType<typeof providerForm> }) {
  const { saved, draft, busy, choose, connection } = props.form;
  const url = () => t("服务地址", "Service URL");
  const secret = () => t("API 密钥", "API Key");
  const writing = () => busy() === "save" || busy() === "remove";
  return (
    <>
      <Segmented<AiProviderKind>
        label={t("服务商", "Provider")}
        value={draft().kind}
        options={[
          { value: "anthropic", label: "Anthropic", testID: "ai-provider-anthropic" },
          { value: "openai", label: aiProviderName("openai"), testID: "ai-provider-openai" },
        ]}
        onChange={choose}
      />
      <Label title={url()}>
        <Input testID="ai-provider-url" accessibilityLabel={url()} value={draft().baseUrl}
          placeholder={draft().kind === "anthropic" ? ANTHROPIC_BASE_URL : "https://models.example.com/v1"}
          autoCorrect={false} autoCapitalize="none" keyboardType="url" disabled={writing()}
          onChange={({ value }) => connection({ baseUrl: value, apiKey: "" })} class={INPUT} />
      </Label>
      <If when={IN_BROWSER}>
        <Prose>{t(`本网站允许的来源：${aiWebOrigins(draft().kind).join("、")}`, `Allowed on this site: ${aiWebOrigins(draft().kind).join(", ")}`)}</Prose>
      </If>
      <Label title={secret()}>
        <Input testID="ai-provider-key" accessibilityLabel={secret()} value={draft().apiKey} masked
          placeholder={keepsAiProviderKey(draft(), saved()) ? t("已设置，留空沿用", "Configured. Leave blank to keep it") : t("粘贴 API 密钥", "Paste an API key")}
          autoCorrect={false} autoCapitalize="none" disabled={writing()}
          onChange={({ value }) => connection({ apiKey: value })} class={INPUT} />
      </Label>
    </>
  );
}

function Removal(props: { form: ReturnType<typeof providerForm> }) {
  const { saved, removing, busy, remove } = props.form;
  return (
    <If when={saved() !== null}>
      <Row
        label={t("移除配置", "Remove Configuration")}
        description={removing() ? t("从这台设备移除模型配置和 API 密钥？", "Remove the model configuration and API key from this device?") : undefined}
        control={
          <If when={removing()} else={<Button testID="ai-provider-remove" variant="danger" disabled={!!busy()} label={t("移除配置", "Remove Configuration")} onPress={() => removing.set(true)} />}>
            <Button testID="ai-provider-confirm-remove" variant="danger" disabled={!!busy()} label={t("确认移除", "Remove")} onPress={remove} />
            <Button disabled={!!busy()} label={t("取消", "Cancel")} onPress={() => removing.set(false)} />
          </If>
        }
      />
    </If>
  );
}

/** 密钥存在哪（明文，nsh 没有钥匙串接口）、什么会发给服务商；规则见 .claude/rules/security.md 的 AI 编辑一条。 */
const credentialNote = () => (IN_BROWSER
  ? t(
    "API 密钥以明文存在这个浏览器里，移除配置会删除。获取模型时浏览器直接把密钥发给服务商；生成时把选中的文字和操作指令直接发给服务商，不经过 Pairdown 的服务器。",
    "Your API key is saved in plain text in this browser and is deleted when you remove the configuration. Getting models sends the key directly to your provider. Generating sends the selected text and the instruction directly to your provider, not through Pairdown’s servers.",
  )
  : t(
    "API 密钥以明文存在这台电脑上 Pairdown 自己的存储里（不是钥匙串），移除配置会删除。获取模型时把密钥发给服务商；生成时把选中的文字和操作指令直接发给服务商。",
    "Your API key is saved in plain text in Pairdown’s local storage, outside Keychain, and is deleted when you remove the configuration. Getting models sends the key to your provider. Generating sends the selected text and the instruction directly to your provider.",
  ));

export function AiProviderPanel() {
  const form = providerForm();
  const { draft, busy, notice, fetchModels, save } = form;
  return (
    <View class="gap-4">
      <Group testID="ai-provider-settings">
        <If when={busy() !== "initial"} else={<Block><Prose>{t("正在读取配置…", "Loading configuration…")}</Prose></Block>}>
          <Block>
            <ConnectionFields form={form} />
            <ModelPicker form={form} />
            <View class="flex-row flex-wrap items-center gap-2">
              <Button testID="ai-provider-load" variant="outline" disabled={!!busy()} label={busy() === "models" ? t("正在获取…", "Getting models…") : t("获取模型", "Get Models")} onPress={fetchModels} />
              <Button testID="ai-provider-save" variant="primary" disabled={!!busy() || !draft().model} label={t("保存", "Save")} onPress={save} />
            </View>
          </Block>
          <Removal form={form} />
        </If>
        <Row testID="ai-provider-credential" label={t("存在哪、发给谁", "Storage and Sharing")} description={credentialNote()} />
        <Row
          label={t("AI 编辑指南", "AI Editing Guide")}
          control={<Button testID="ai-provider-guide" variant="outline" label={t("打开指南", "Open Guide")} onPress={openAiGuide} />}
        />
      </Group>
      <If when={notice()}>{(item) => <Callout testID="ai-provider-notice" tone={item().error ? "danger" : "info"} announce>{item().text}</Callout>}</If>
    </View>
  );
}
