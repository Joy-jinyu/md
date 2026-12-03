import os
import unittest
from contextlib import suppress
from pathlib import Path

from playwright.sync_api import Error, expect, sync_playwright


ORIGIN = os.environ.get("E2E_ORIGIN", "http://127.0.0.1:8813")
AI_ORIGIN = os.environ.get("E2E_AI_ORIGIN", "https://api.openai.com")
ARTIFACTS = Path("dist/e2e")
expect.set_options(timeout=10000)


def run_command(page, name):
    page.keyboard.press("ControlOrMeta+Shift+p")
    palette = page.get_by_test_id("palette")
    palette.get_by_placeholder("Type a command or heading…").fill(name)
    palette.get_by_text(name, exact=True).filter(visible=True).click()
    expect(palette).to_be_hidden()


class WebTests(unittest.TestCase):
    def test_ai_edit_example_and_model_connection(self):
        base = f"{AI_ORIGIN}/v1"
        key = "fixture-key"
        original = "Please finish the release notes soon."
        replacement = "Finish the release notes."
        untouched = "This paragraph stays."
        calls = []
        cors_headers = {
            "access-control-allow-origin": ORIGIN,
            "access-control-allow-methods": "GET, POST, OPTIONS",
            "access-control-allow-headers": "authorization, content-type",
        }

        def provider(route):
            request = route.request
            if request.method == "OPTIONS":
                route.fulfill(status=204, headers=cors_headers)
                return
            calls.append((request.method, request.url, request.headers.get("authorization"), request.post_data_json))
            if request.method == "GET" and request.url == f"{base}/models":
                route.fulfill(headers=cors_headers, json={"data": [{"id": "fixture-model"}]})
            elif request.method == "POST" and request.url == f"{base}/chat/completions":
                route.fulfill(headers=cors_headers, json={"choices": [{"message": {"content": replacement}}]})
            else:
                route.abort()

        with sync_playwright() as playwright:
            browser = playwright.chromium.launch()
            try:
                page = browser.new_page(locale="en-US", viewport={"width": 1280, "height": 860})
                page.route(f"{AI_ORIGIN}/**", provider)
                page.goto(ORIGIN)
                expect(page.get_by_test_id("pairdown-ready")).to_be_visible()
                editor = page.get_by_test_id("editor")

                run_command(page, "AI Edit")
                dialog = page.get_by_test_id("ai-edit")
                dialog.get_by_role("button", name="Try an Example").click()
                dialog.get_by_role("button", name="Generate Preview").click()
                expect(dialog.get_by_test_id("ai-suggestion")).to_contain_text("owner to be confirmed")
                dialog.get_by_role("button", name="Apply to Sample").click()
                dialog.get_by_role("button", name="Undo Sample Change").click()
                expect(dialog.get_by_test_id("ai-suggestion")).to_be_hidden()
                dialog.get_by_role("button", name="AI Editing Guide").click()
                guide = page.get_by_test_id("ai-guide")
                expect(guide).to_be_visible()
                guide.get_by_role("button", name="Close").click()
                expect(editor.get_by_role("button", name="Start writing here…")).to_be_visible()
                self.assertEqual(calls, [])

                page.get_by_test_id("open-settings").click()
                page.get_by_test_id("settings-tab-ai-provider").click()
                settings = page.get_by_test_id("ai-provider-settings")
                settings.get_by_test_id("ai-provider-openai").click()
                expect(settings.get_by_test_id("ai-provider-url").locator("input")).to_have_value("https://api.openai.com/v1")
                settings.get_by_test_id("ai-provider-url").locator("input").fill(base)
                settings.get_by_test_id("ai-provider-key").locator("input").fill(key)
                self.assertEqual(calls, [])
                settings.get_by_test_id("ai-provider-load").click()
                expect(page.get_by_test_id("ai-provider-notice")).to_contain_text("1 model available")
                settings.get_by_role("combobox", name="Model").click()
                page.get_by_text("fixture-model", exact=True).filter(visible=True).click()
                settings.get_by_test_id("ai-provider-save").click()
                expect(page.get_by_test_id("ai-provider-notice")).to_contain_text("Settings saved.")
                self.assertEqual(calls, [("GET", f"{base}/models", f"Bearer {key}", None)])
                page.get_by_test_id("settings-done").click()

                editor.get_by_role("button", name="Start writing here…").click()
                page.keyboard.insert_text(original)
                page.keyboard.press("Enter")
                page.keyboard.insert_text(untouched)
                editor.get_by_text(original, exact=True).filter(visible=True).click()
                run_command(page, "Select Current Line")
                page.get_by_test_id("bar-ai-edit").click()
                dialog.get_by_role("button", name="Shorten").click()
                expect(dialog.get_by_test_id("ai-send-scope")).to_contain_text(base)
                expect(dialog.get_by_test_id("ai-original")).to_have_text(original)
                dialog.get_by_role("button", name="Generate Preview").click()
                expect(dialog.get_by_test_id("ai-suggestion")).to_have_text(replacement)
                expect(editor).to_contain_text(original)
                self.assertEqual(len(calls), 2)
                method, url, authorization, payload = calls[1]
                self.assertEqual((method, url, authorization), ("POST", f"{base}/chat/completions", f"Bearer {key}"))
                self.assertEqual(payload["model"], "fixture-model")
                self.assertEqual([message["role"] for message in payload["messages"]], ["system", "user"])
                self.assertEqual(payload["messages"][1]["content"], original)
                dialog.get_by_role("button", name="Replace Selection").click()
                expect(editor).to_contain_text(replacement)
                expect(editor).to_contain_text(untouched)
                page.keyboard.press("ControlOrMeta+z")
                expect(editor).to_contain_text(original)
                expect(editor).to_contain_text(untouched)
            finally:
                browser.close()

    def test_create_edit_and_reload_document(self):
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch()
            context = browser.new_context(locale="en-US", viewport={"width": 1280, "height": 860})
            context.tracing.start(screenshots=True, snapshots=True, sources=True)
            page = context.new_page()
            try:
                page.goto(ORIGIN)
                expect(page.get_by_test_id("pairdown-ready")).to_be_visible()
                expect(page.get_by_test_id("sync-status")).to_be_visible()
                editor = page.get_by_test_id("editor")
                expect(editor).to_be_visible()
                placeholder = editor.get_by_role("button", name="Start writing here…")
                saved = page.get_by_text("Saved", exact=True).filter(visible=True)

                first_title = "First document"
                placeholder.click()
                page.keyboard.type("# ")
                page.keyboard.insert_text(first_title)
                expect(editor).to_contain_text(first_title)
                expect(saved).to_be_visible()

                sidebar = page.get_by_test_id("sidebar")
                if not sidebar.is_visible():
                    page.get_by_test_id("toggle-sidebar").click()
                sidebar.hover()
                sidebar.get_by_test_id("doc-new").click()
                expect(placeholder).to_be_visible()

                second_title = "Second document"
                placeholder.click()
                page.keyboard.type("# ")
                page.keyboard.insert_text(second_title)
                expect(editor).to_contain_text(second_title)
                expect(saved).to_be_visible()

                page.reload()
                expect(page.get_by_test_id("pairdown-ready")).to_be_visible()
                expect(editor).to_contain_text(second_title)
                if not sidebar.is_visible():
                    page.get_by_test_id("toggle-sidebar").click()
                sidebar.get_by_role("button", name="Untitled", exact=True).click()
                expect(editor).to_contain_text(first_title)
                sidebar.get_by_role("button", name="Untitled 2", exact=True).click()
                expect(editor).to_contain_text(second_title)
            except Exception:
                ARTIFACTS.mkdir(parents=True, exist_ok=True)
                with suppress(Error):
                    page.screenshot(path=ARTIFACTS / "editor.png", timeout=3000)
                with suppress(Error):
                    context.tracing.stop(path=ARTIFACTS / "editor-trace.zip")
                raise
            finally:
                browser.close()

    def test_search_header_never_shows_title_with_search_field(self):
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch()
            try:
                page = browser.new_page(locale="en-US", viewport={"width": 1280, "height": 860})
                page.goto(ORIGIN)
                expect(page.get_by_test_id("pairdown-ready")).to_be_visible()
                sidebar = page.get_by_test_id("sidebar")
                if not sidebar.is_visible():
                    page.get_by_test_id("toggle-sidebar").click()
                sidebar.get_by_test_id("sidebar-switch").click()
                expect(sidebar.get_by_test_id("sidebar-title")).to_have_text("Outline")
                page.evaluate("""() => {
                    const shown = (el) => {
                        if (!el || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
                        const box = el.getBoundingClientRect();
                        return box.width > 0 && box.height > 0;
                    };
                    // 标题收起时留下一个没有字的空盒子在缩小，用户看不见；有字（Documents 或 Outline）才算露出来
                    const titleShown = () => [...document.querySelectorAll('[data-testid=sidebar-title]')]
                        .some((el) => shown(el) && el.textContent.trim() !== '');
                    const searchShown = () => [...document.querySelectorAll('[data-testid=doc-search]')].some(shown);
                    window.headerFrames = { total: 0, both: 0 };
                    const end = performance.now() + 1000;
                    const sample = () => {
                        window.headerFrames.total += 1;
                        if (titleShown() && searchShown()) window.headerFrames.both += 1;
                        if (performance.now() < end) requestAnimationFrame(sample);
                    };
                    requestAnimationFrame(sample);
                }""")
                page.keyboard.press("ControlOrMeta+Shift+f")
                expect(sidebar.get_by_test_id("doc-search")).to_be_visible()
                page.wait_for_timeout(1100)
                frames = page.evaluate("window.headerFrames")
                self.assertGreater(frames["total"], 20)
                self.assertEqual(frames["both"], 0)
                expect(sidebar.get_by_test_id("sidebar-title")).to_be_hidden()
                sidebar.get_by_test_id("sidebar-search").click()
                expect(sidebar.get_by_test_id("sidebar-title")).to_have_text("Documents")
                expect(sidebar.get_by_test_id("sidebar-title")).to_be_visible()
            finally:
                browser.close()

    def test_worker_routes_and_static_headers(self):
        with sync_playwright() as playwright:
            request = playwright.request.new_context(base_url=ORIGIN)
            editor = request.get("/")
            self.assertEqual(editor.status, 200)
            self.assertIn("Pairdown", editor.text())
            self.assertEqual(editor.headers.get("x-content-type-options"), "nosniff")
            directives = editor.headers.get("content-security-policy", "").split(";")
            connect = next(directive.split()[1:] for directive in directives if directive.strip().startswith("connect-src "))
            self.assertIn("https://api.openai.com", connect)
            self.assertIn("https://api.anthropic.com", connect)
            self.assertIn(AI_ORIGIN, connect)
            self.assertNotIn("https:", connect)
            self.assertFalse(any("*" in source for source in connect))

            landing = request.get("/lp/")
            self.assertEqual(landing.status, 200)
            self.assertIn('id="desk-art"', landing.text())
            self.assertIn(f'rel="canonical" href="{ORIGIN}/lp/"', landing.text())
            self.assertIn("form-action 'none'", landing.headers.get("content-security-policy", ""))

            token = request.post("/token")
            self.assertEqual(token.status, 403)
            self.assertEqual(token.json(), {"error": "origin_not_allowed"})

            same_origin = request.post("/token", headers={"Origin": ORIGIN}, data={})
            self.assertEqual(same_origin.status, 400)
            self.assertEqual(same_origin.json(), {"error": "bad_request"})


if __name__ == "__main__":
    unittest.main()
