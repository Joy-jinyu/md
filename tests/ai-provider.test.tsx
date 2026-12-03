import { expect, open, test } from "nsh/test";
import { normalizeAiBaseUrl } from "../src/features/ai/provider";
import { AI_PROVIDER_KEY } from "../src/store/ai-provider";
import { memoryFs } from "./fixtures/memory-fs";

const BASE = "https://models.example.test/compat/v1";
const API_KEY = "fake-provider-key";
const MAC = { platform: "macos" as const, width: 1280, height: 860 };

test("model endpoints accept HTTPS API paths and reject URL user info, queries, fragments, and insecure transport", () => {
  expect(normalizeAiBaseUrl(" https://models.example.test/ ")).toBe("https://models.example.test/v1");
  expect(normalizeAiBaseUrl(BASE + "/")).toBe(BASE);
  for (const url of ["http://models.example.test", "https://user:pass@models.example.test", BASE + "?key=fake", BASE + "#fragment"]) {
    expect(normalizeAiBaseUrl(url)).toBe(null);
  }
});

test("macOS settings fetch models only on request, save a selected model, and remove the connection", async () => {
  const app = await open("../App.tsx", {
    ...MAC,
    modules: memoryFs().modules,
    network: { [`GET ${BASE}/models`]: { body: { data: [{ id: "test-model" }] } } },
  });
  try {
    await app.waitFor("id:pairdown-ready");
    await app.keyboard.press("mod+,");
    await app.press("id:settings-tab-ai-provider");
    await app.press("id:ai-provider-openai");
    await app.type("id:ai-provider-url", BASE);
    await app.type("id:ai-provider-key", API_KEY);
    expect(app.requests().filter((request) => request.url.startsWith(BASE))).toEqual([]);
    await app.press("id:ai-provider-load");
    await app.waitFor("text:1 model available");
    const [request] = app.requests().filter((entry) => entry.url.startsWith(BASE));
    expect(request.url).toBe(`${BASE}/models`);
    expect(request.headers.authorization).toBe(`Bearer ${API_KEY}`);
    await app.press("id:ai-provider-model");
    await app.press("text:test-model");
    await app.press("id:ai-provider-save");
    await app.waitFor("text:Settings saved.");
    expect(JSON.parse(app.storage()[AI_PROVIDER_KEY] ?? "{}")).toEqual({ kind: "openai", baseUrl: BASE, apiKey: API_KEY, model: "test-model" });
    await app.press("id:ai-provider-remove");
    await app.press("id:ai-provider-confirm-remove");
    await app.waitFor("text:Configuration removed.");
    expect(app.storage()[AI_PROVIDER_KEY]).toBe(undefined);
  } finally {
    app.dispose();
  }
});

test("saved credentials are unavailable after a connection changes", async () => {
  const app = await open("../App.tsx", {
    ...MAC,
    modules: memoryFs().modules,
    storage: { [AI_PROVIDER_KEY]: JSON.stringify({ kind: "openai", baseUrl: BASE, apiKey: API_KEY, model: "test-model" }) },
  });
  try {
    await app.waitFor("id:pairdown-ready");
    await app.keyboard.press("mod+,");
    await app.press("id:settings-tab-ai-provider");
    await app.waitFor("text:test-model");
    await app.clear("id:ai-provider-url");
    await app.type("id:ai-provider-url", "https://models.example.test/other/v1");
    await app.press("id:ai-provider-load");
    await app.waitFor("text:Enter the API key for this service URL.");
    expect(app.requests().filter((request) => request.url.includes("example.test"))).toEqual([]);
  } finally {
    app.dispose();
  }
});

test("a redirected model endpoint is rejected without contacting the redirect target", async () => {
  const target = "https://other.example.test/models";
  const app = await open("../App.tsx", {
    ...MAC,
    modules: memoryFs().modules,
    storage: { [AI_PROVIDER_KEY]: JSON.stringify({ kind: "openai", baseUrl: BASE, apiKey: API_KEY, model: "test-model" }) },
    network: {
      [`GET ${BASE}/models`]: { status: 307, headers: { location: target } },
      [`GET ${target}`]: { body: { data: [{ id: "redirected" }] } },
    },
  });
  try {
    await app.waitFor("id:pairdown-ready");
    await app.keyboard.press("mod+,");
    await app.press("id:settings-tab-ai-provider");
    await app.waitFor("text:test-model");
    await app.press("id:ai-provider-load");
    await app.waitFor("text:Could not reach the model service. Check your connection and service URL, then try again.");
    expect(app.requests().filter((request) => request.url.includes("example.test")).map((request) => request.url)).toEqual([`${BASE}/models`]);
  } finally {
    app.dispose();
  }
});

test("browser settings require an exact allowed origin before sending credentials", async () => {
  const unlisted = "https://api.openai.com.unlisted.example.test/v1";
  const app = await open("../App.tsx", {
    ...MAC,
    platform: "web",
    network: { [`GET ${unlisted}/models`]: { body: { data: [{ id: "unexpected" }] } } },
  });
  try {
    await app.waitFor("id:pairdown-ready");
    await app.keyboard.press("mod+,");
    await app.press("id:settings-tab-ai-provider");
    await app.press("id:ai-provider-openai");
    await app.clear("id:ai-provider-url");
    await app.type("id:ai-provider-url", unlisted);
    await app.type("id:ai-provider-key", API_KEY);
    await app.press("id:ai-provider-load");
    await app.waitFor("text:This web deployment does not allow that model service URL. Choose a source listed in Settings.");
    expect(app.requests().filter((request) => request.url.startsWith(unlisted))).toEqual([]);
    expect(app.storage()[AI_PROVIDER_KEY]).toBe(undefined);
  } finally {
    app.dispose();
  }
});

test("browser Anthropic requests declare direct access only to the official origin", async () => {
  const url = "https://api.anthropic.com/v1/models?limit=1000";
  const app = await open("../App.tsx", {
    ...MAC,
    platform: "web",
    network: { [`GET ${url}`]: { body: { data: [{ id: "test-claude" }] } } },
  });
  try {
    await app.waitFor("id:pairdown-ready");
    await app.keyboard.press("mod+,");
    await app.press("id:settings-tab-ai-provider");
    await app.type("id:ai-provider-key", API_KEY);
    await app.press("id:ai-provider-load");
    await app.waitFor("text:1 model available");
    const [request] = app.requests().filter((entry) => entry.url === url);
    expect(request.headers["anthropic-dangerous-direct-browser-access"]).toBe("true");
    expect(request.headers["x-api-key"]).toBe(API_KEY);
  } finally {
    app.dispose();
  }
});

// nsh nightly 2026-12-02 一度让按钮里的对勾出现后，页面上按钮的字全不见了（src/ui/button.tsx）
test("switching the provider keeps every option's name and the buttons' words on screen", async () => {
  const app = await open("../App.tsx", { ...MAC, platform: "web" });
  try {
    await app.waitFor("id:pairdown-ready");
    await app.keyboard.press("mod+,");
    await app.press("id:settings-tab-ai-provider");
    await app.waitFor("text:Get Models");
    for (const option of ["id:ai-provider-openai", "id:ai-provider-anthropic"]) {
      await app.press(option);
      await app.wait(100);
      for (const words of ["Anthropic", "OpenAI-compatible", "Get Models", "Save", "Open Guide"]) expect(app.texts()).toContain(words);
    }
  } finally {
    app.dispose();
  }
});

test("the model settings say the key is kept in plain text and that selected text goes straight to the provider", async () => {
  for (const [platform, where] of [["web", "in this browser"], ["macos", "outside Keychain"]] as const) {
    const app = await open("../App.tsx", { ...MAC, platform, modules: memoryFs().modules });
    try {
      await app.waitFor("id:pairdown-ready");
      await app.keyboard.press("mod+,");
      await app.press("id:settings-tab-ai-provider");
      await app.waitFor("id:ai-provider-credential");
      const said = app.texts().find((text) => text.startsWith("Your API key is saved in plain text")) ?? "";
      expect(said.includes(where)).toBe(true);
      expect(said.includes("deleted when you remove the configuration")).toBe(true);
      expect(said.includes("sends the selected text and the instruction directly to your provider")).toBe(true);
    } finally {
      app.dispose();
    }
  }
});
