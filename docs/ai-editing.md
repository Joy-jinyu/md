# AI Editing in Pairdown

[简体中文](#pairdown-ai-编辑指南)

AI editing is available in the rich text editor on the web and macOS. Select text to open **AI Edit** from the selection toolbar. You can also open the command palette with **⌘⇧P** on a Mac or **Ctrl+Shift+P** elsewhere and search for **AI Edit**. The command palette, AI panel, and model settings all open the in-app guide.

## Get started in one minute

1. Open **AI Edit** and choose **Try an Example**.
2. Choose **Generate Preview** to see how Extract Tasks turns the built-in meeting note into a Markdown checklist.
3. Review the preview, apply it to the example, and try undoing the change. The example works offline and is separate from your document.

Try **Polish** to make prose clearer, **Shorten** to cut repetition, or **Extract Tasks** to turn explicit actions into checkboxes. Check the suggestion against your source before applying it, especially names, dates, and Markdown formatting.

## Set up a model provider

1. Open **Settings → Model Provider**.
2. Choose **Anthropic** or **OpenAI-compatible**. Use the provider's HTTPS API base URL, such as `https://api.anthropic.com` or `https://api.openai.com/v1`.
3. Enter your **API Key**, click **Get Models**, and choose a model from the list.
4. Click **Save**. When editing your settings, you can leave the API key field empty to keep your existing key if the provider and service URL are unchanged.

The web app stores the key in this browser profile. The macOS app stores it in its local app storage. Use **Remove Configuration** to clear the saved provider and key.

The web app allows the official Anthropic and OpenAI origins and any compatible HTTPS origins the site operator configures for the deployment. The provider must allow cross-origin requests from the Pairdown site. See [Web deployment](#web-deployment) to add an origin to a self-hosted build.

## Edit and review

1. Select text from plain paragraphs and open **AI Edit**. Extract Tasks requires whole paragraphs.
2. Choose an action and check the provider and send scope before generating.
3. Compare the original and suggestion. Choose **Replace Selection** to apply the suggestion, **Regenerate** to request another one, or **Close** to discard it.
4. To undo a replacement, press **⌘Z** on a Mac or **Ctrl+Z** elsewhere in the editor.

## What gets sent

For each generation, Pairdown sends the selected Markdown and the editing instruction directly to the configured provider. The request identifies the model and authenticates with your API key. Fetching the model list also uses the key and requires no document text. Check your provider's data handling terms before submitting sensitive text.

## Troubleshooting

- **Provider isn’t set up.** Use the offline example or open **Settings → Model Provider**.
- **Fetching models or generating fails.** Check your network, API base URL, and key. For a custom endpoint, verify that it supports model listing and chat completions using the OpenAI-compatible API. In the web app, also check that the origin is enabled for this deployment and that the service allows cross-origin requests from the Pairdown site.
- **The original changed during generation.** Select the text again in the current document and generate a fresh preview.

## Web deployment

For a self-hosted web build, set `PAIRDOWN_AI_WEB_ORIGINS` to a comma-separated list of extra HTTPS origins, for example `https://models.example.com,https://other.example.com:8443`. Use origins without paths in this variable, then enter the full API base URL, such as `https://models.example.com/v1`, in the app. Rebuild and redeploy the web package after changing the list.

# Pairdown AI 编辑指南

AI 编辑适用于网页版和 macOS 版的富文本编辑器。选中文字后，在浮动条点「AI 编辑」。也可以在 Mac 上按 **⌘⇧P**，在其他电脑上按 **Ctrl+Shift+P**，在命令面板搜索「AI 编辑」。命令面板、AI 编辑面板和模型设置都能打开应用内指南。

## 一分钟上手

1. 打开「AI 编辑」，点「试用示例」。
2. 点「生成预览」，看看「提取待办」怎样把内置会议笔记变成 Markdown 复选框列表。
3. 检查预览，将结果应用到示例，再试着撤销。示例可以离线使用，改动只发生在示例里。

「润色」可以让句子更清楚，「精简」可以删去重复内容，「提取待办」可以把明确的行动整理成复选框。应用前对照原文检查建议，尤其是姓名、日期和 Markdown 格式。

## 配置模型服务商

1. 打开「设置 → 模型服务商」。
2. 选择「Anthropic」或「OpenAI 兼容」，填写服务商的 HTTPS API 基础地址，例如 `https://api.anthropic.com` 或 `https://api.openai.com/v1`。
3. 输入「API 密钥」，点「获取模型」，从列表中选择一个模型。
4. 点「保存」。修改配置时，如果服务商和服务地址都相同，可以把密钥留空，继续使用已保存的密钥。

网页版把密钥保存在当前浏览器的用户配置中。macOS 版把密钥保存在本机应用存储里。点「移除配置」可以删除保存的服务配置和密钥。

网页版允许连接 Anthropic、OpenAI 官方域名和部署时配置的兼容 HTTPS 来源。模型服务也需要允许来自 Pairdown 站点的跨域请求。自部署设置见[网页部署](#网页部署)。

## 编辑、预览与撤销

1. 选中普通段落中要编辑的文字，打开「AI 编辑」。「提取待办」需要选中完整段落。
2. 选择操作，确认服务商和发送范围后生成预览。
3. 对照原文和建议稿，点「替换选区」应用建议，点「重新生成」再请求一次，或者点「关闭」丢弃建议。
4. 在编辑器中，Mac 按 **⌘Z**，其他电脑按 **Ctrl+Z** 撤销替换。

## 会发送哪些内容

每次生成时，Pairdown 直接向配置的服务商发送选区的 Markdown 和操作指令。请求会注明模型，并使用你的 API 密钥认证。获取模型列表也会用到密钥，这一步无需发送文档内容。处理敏感文字前，请查看服务商的数据处理说明。

## 遇到问题

- **还没配置模型服务商。** 可以先用离线示例，或者打开「设置 → 模型服务商」。
- **获取模型或生成失败。** 检查网络、API 基础地址和密钥。如果使用自定义端点，确认它支持 OpenAI 兼容的模型列表和对话生成接口。使用网页版时，再检查当前部署是否允许这个地址，以及服务商是否允许来自 Pairdown 站点的跨域请求。
- **生成期间原文发生变化。** 回到当前文档重新选择文字，再生成预览。

## 网页部署

自部署网页版时，可用 `PAIRDOWN_AI_WEB_ORIGINS` 指定额外的 HTTPS 来源，用逗号分隔，例如 `https://models.example.com,https://other.example.com:8443`。环境变量中填写不含路径的来源，在应用设置里填写完整的 API 基础地址，例如 `https://models.example.com/v1`。调整列表后，重新构建并部署网页产物。
