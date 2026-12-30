"""Static integrity & HTTP smoke tests for ChatDock (zero external dependencies)."""

from __future__ import annotations

import functools
import http.server
import json
import pathlib
import re
import threading
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parents[1]

REQUIRED_FILES = [
    "index.html",
    "icon.svg",
    "manifest.webmanifest",
    "sw.js",
    "css/style.css",
    "js/i18n.js",
    "js/providers.js",
    "js/highlight.js",
    "js/math.js",
    "js/pdf.js",
    "js/markdown.js",
    "js/api.js",
    "js/store.js",
    "js/app.js",
    "README.md",
    "LICENSE",
]


def check_required_files() -> None:
    missing = [rel for rel in REQUIRED_FILES if not (ROOT / rel).is_file()]
    assert not missing, f"Missing required files: {missing}"


def check_manifest_json() -> None:
    data = json.loads((ROOT / "manifest.webmanifest").read_text(encoding="utf-8"))
    assert data["name"] == "ChatDock"
    assert data["display"] == "standalone"
    for icon in data.get("icons", []):
        src = icon["src"].lstrip("./")
        assert (ROOT / src).is_file(), f"Missing manifest icon: {src}"


def check_html_and_js_references() -> None:
    html = (ROOT / "index.html").read_text(encoding="utf-8")
    assert 'data-theme="light"' in html, "Expected default theme to be light"
    assert "@fontsource-variable/estedad" in html, "Expected Estedad Variable font stylesheet"
    for mode_id in ("modeSwitcher", "optsImage", "optsVideo", "optsAudio", "btnMic"):
        assert f'id="{mode_id}"' in html, f"Missing v2 multimodal element: {mode_id}"

    store_code = (ROOT / "js" / "store.js").read_text(encoding="utf-8")
    assert "profiles: []" in store_code and "chats: []" in store_code, "Initial state must start empty without default provider or chat"

    local_refs = re.findall(r'(?:href|src)="(\./[^"]+)"', html)
    assert local_refs, "No local asset references found in index.html"
    for ref in local_refs:
        target = ROOT / ref.removeprefix("./")
        assert target.is_file(), f"Broken HTML reference: {ref} -> {target}"

    import_re = re.compile(r"""import\s+[\s\S]*?\s+from\s+['"](\./[^'"]+)['"]""")
    for js_file in sorted((ROOT / "js").glob("*.js")):
        code = js_file.read_text(encoding="utf-8")
        for imp in import_re.findall(code):
            target = (js_file.parent / imp).resolve()
            assert target.is_file(), f"Broken ES import in {js_file.name}: {imp}"

    # Verify every getElementById(...) in app.js exists in index.html or is dynamically created in app.js
    app_code = (ROOT / "js" / "app.js").read_text(encoding="utf-8")
    html_ids = set(re.findall(r'\bid="([^"]+)"', html))
    dynamic_ids = set(re.findall(r'\bid="([^"]+)"', app_code))
    used_ids = set(re.findall(r"\bel\('([^']+)'\)", app_code))
    missing_ids = sorted(used_ids - html_ids - dynamic_ids)
    assert not missing_ids, f"IDs referenced in app.js missing in index.html: {missing_ids}"


def check_http_serving() -> None:
    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(ROOT))

    class QuietHandler(http.server.SimpleHTTPRequestHandler):
        def __init__(self, *args, **kwargs):
            super().__init__(*args, directory=str(ROOT), **kwargs)

        def log_message(self, format, *args):
            pass

    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), QuietHandler)
    port = server.server_address[1]
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/", timeout=5) as resp:
            assert resp.status == 200
            body = resp.read().decode("utf-8")
            assert "ChatDock" in body
            assert "providerModal" in body
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/js/app.js", timeout=5) as resp:
            assert resp.status == 200
    finally:
        server.shutdown()
        server.server_close()


def main() -> None:
    check_required_files()
    check_manifest_json()
    check_html_and_js_references()
    check_http_serving()
    print("OK: All ChatDock static, ES-import, DOM-ID, manifest, and HTTP checks passed.")


if __name__ == "__main__":
    main()
