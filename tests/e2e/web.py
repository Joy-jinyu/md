import os
import unittest
from contextlib import suppress
from pathlib import Path

from playwright.sync_api import Error, expect, sync_playwright


ORIGIN = os.environ.get("E2E_ORIGIN", "http://127.0.0.1:8813")
ARTIFACTS = Path("dist/e2e")
expect.set_options(timeout=10000)


class WebTests(unittest.TestCase):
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
                saved = page.get_by_text("Saved", exact=True)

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
                sidebar.get_by_role("button", name=first_title, exact=True).click()
                expect(editor).to_contain_text(first_title)
                sidebar.get_by_role("button", name=second_title, exact=True).click()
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

    def test_worker_routes_and_static_headers(self):
        with sync_playwright() as playwright:
            request = playwright.request.new_context(base_url=ORIGIN)
            editor = request.get("/")
            self.assertEqual(editor.status, 200)
            self.assertIn("Pairdown", editor.text())
            self.assertEqual(editor.headers.get("x-content-type-options"), "nosniff")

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
