import { Scroll, Text, View } from "nsh";
import { Dialog } from "nsh/base";
import { t } from "../../i18n";
import { APPLE_KEYS, IN_BROWSER } from "../../platform";
import { Button } from "../../ui/button";
import { EscapeCloses } from "../../ui/escape";

const PALETTE_SHORTCUT = APPLE_KEYS ? "⌘⇧P" : "Ctrl+Shift+P";
const UNDO_SHORTCUT = APPLE_KEYS ? "⌘Z" : "Ctrl+Z";

function GuideSection(props: { title: string; body: string }) {
  return (
    <View class="gap-1">
      <Text class="text-sm font-medium text-strong">{props.title}</Text>
      <Text class="select-text text-xs leading-5 text-foreground">{props.body}</Text>
    </View>
  );
}

export function AiGuide(props: { open: boolean; onClose: () => void }) {
  const title = () => t("AI 编辑指南", "AI Editing Guide");
  return (
    <Dialog
      testID="ai-guide"
      open={props.open}
      accessibilityLabel={title()}
      animation="fade"
      closeOnEscape
      closeOnBackdropPress
      onOpenChange={({ open }) => !open && props.open && props.onClose()}
      backdropClass="bg-scrim"
      class="mx-auto mt-8 w-full max-w-[600px] px-4"
    >
      <EscapeCloses onEscape={props.onClose} />
      <View class="overflow-hidden rounded-(--radius) border border-border bg-popover">
        <View class="border-b border-border px-4 py-3">
          <Text class="text-sm font-medium text-strong">{title()}</Text>
        </View>
        <Scroll class="max-h-[400px]">
          <View class="gap-4 px-4 py-3">
            <GuideSection
              title={t("一分钟上手", "Get started in one minute")}
              body={t(
                `在命令面板（${PALETTE_SHORTCUT}）搜索「AI 编辑」，点「试用示例」。用内置会议笔记试一遍提取待办、预览、应用和撤销。示例可离线使用，改动只发生在示例里。`,
                `Search for “AI Edit” in the command palette (${PALETTE_SHORTCUT}) and choose “Try an Example.” Use the sample meeting note to practice extracting tasks, previewing, applying, and undoing. The example works offline and edits only the sample.`,
              )}
            />
            <GuideSection
              title={t("选择一项操作", "Choose an action")}
              body={t(
                "润色可以让句子更清楚，精简可以缩短文字，提取待办可以把明确的行动整理成 Markdown 复选框。原文没写清的负责人和日期需要你确认。",
                "Polish makes sentences clearer. Shorten makes text more concise. Extract Tasks turns explicit actions into Markdown checkboxes. Confirm owners and dates when the original leaves them open.",
              )}
            />
            <GuideSection
              title={t("配置模型服务商", "Set up a model provider")}
              body={t(
                "打开「设置 → 模型服务商」，选择 Anthropic 或 OpenAI 兼容，填写 HTTPS 服务地址和 API 密钥。点「获取模型」，从列表选一个模型，再保存。换服务商或地址时，需要重新填写密钥。",
                "Open Settings → Model Provider. Choose Anthropic or OpenAI-compatible and enter the HTTPS service URL and API key. Click Get Models, choose a model from the list, then save. Enter a key again when you change the provider or URL.",
              )}
            />
            <GuideSection
              title={t("密钥存放位置", "Where your key is stored")}
              body={IN_BROWSER
                ? t(
                    "密钥保存在当前浏览器的用户配置中。点「移除配置」可以删除。网页版支持 Anthropic、OpenAI 官方地址和当前部署允许的兼容地址，服务商也要允许来自本站的跨域请求。",
                    "Your key is saved in this browser profile. Choose Remove Configuration to clear it. The web app supports official Anthropic and OpenAI addresses and compatible addresses enabled for this deployment. The service must allow cross-origin requests from this site.",
                  )
                : t(
                    "密钥保存在这台 Mac 上的应用存储里。点「移除配置」可以删除。",
                    "Your key is saved in the app’s storage on this Mac. Choose Remove Configuration to clear it.",
                  )}
            />
            <GuideSection
              title={t("在文档中预览、替换和撤销", "Preview, replace, and undo in a document")}
              body={t(
                `在富文本模式选中普通段落的文字，从浮动条或命令面板打开「AI 编辑」。选好操作后生成预览，对照原文检查建议稿，再点「替换选区」。点「关闭」可以丢弃建议，替换后可以按 ${UNDO_SHORTCUT} 撤销。`,
                `In the rich text editor, select text in plain paragraphs and open AI Edit from the selection toolbar or command palette. Choose an action and generate a preview. Review the suggestion alongside the original, then click Replace Selection. Close discards the suggestion. Press ${UNDO_SHORTCUT} to undo a replacement.`,
              )}
            />
            <GuideSection
              title={t("会发送哪些内容", "What gets sent")}
              body={t(
                "生成前会显示服务商和发送范围。生成请求会把选区的 Markdown 和操作指令直接发送到所选模型服务。请求包含模型名称，并使用你配置的 API 密钥认证。服务商的数据处理方式见其说明。",
                "Before generating, Pairdown shows the provider and the scope of the request. It sends the selected Markdown and editing instruction directly to the chosen service. The request identifies the model and authenticates with your API key. See your provider’s terms for how it handles requests.",
              )}
            />
            <GuideSection
              title={t("遇到问题", "Troubleshooting")}
              body={t(
                "还没配置时可以先试用示例，或打开模型服务商设置。联网失败时，检查网络、服务地址和密钥后重试。若生成期间原文有改动，回到正文重新选择，再生成预览。",
                "If you haven’t configured a provider yet, try the example or open Model Provider settings. If a request fails, check your connection, service URL, and API key, then retry. If the source changed during generation, select the text again and generate a new preview.",
              )}
            />
          </View>
        </Scroll>
        <View class="flex-row justify-end border-t border-border px-4 py-2">
          <Button testID="ai-guide-close" label={t("关闭", "Close")} autoFocus onPress={props.onClose} />
        </View>
      </View>
    </Dialog>
  );
}
