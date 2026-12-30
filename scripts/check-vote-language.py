"""Guest language changes must preserve unsent votes on this page only."""
import os
import shutil
import socket
import subprocess
import tempfile
import time
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

root = Path(__file__).resolve().parents[1]
with tempfile.TemporaryDirectory(prefix="rendeloom-vote-") as temp:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    origin = f"http://127.0.0.1:{port}"
    env = {**os.environ, "HOST": "127.0.0.1", "PORT": str(port),
           "PUBLIC_ORIGIN": origin, "DATABASE_PATH": str(Path(temp) / "test.sqlite")}
    server = subprocess.Popen(["node", "server/start.mjs"], cwd=root, env=env)
    try:
        for _ in range(100):
            try:
                if urllib.request.urlopen(origin + "/healthz", timeout=1).status == 200:
                    break
            except OSError:
                time.sleep(.1)
        else:
            raise RuntimeError("Local server did not start")
        with sync_playwright() as pw:
            browser = pw.chromium.launch(executable_path=os.getenv("CHROME_BIN") or shutil.which("chromium") or shutil.which("google-chrome"))
            host = browser.new_context()
            def create(path, payload):
                res = host.request.post(origin + path, data=payload, headers={"Origin": origin})
                assert res.ok, (path, res.status)
                return res.json()
            create("/api/auth/register", {"name": "Studio", "email": "studio@example.test", "password": "OnlyForThisRun-987!"})
            base = datetime.now(timezone.utc).replace(microsecond=0)
            slots = [(base + timedelta(days=i)).isoformat().replace("+00:00", "Z") for i in range(2, 5)]
            form = dict(title="Studio planning", timezone="UTC", duration=30, slots=slots)
            poll = create("/api/polls", form)["poll"]["id"]
            series = create("/api/series", dict(form, sessionCount=2))["id"]
            for w, h in ((390, 844), (834, 1194), (1440, 900)):
                for path in ("/demo", "/p/" + poll, "/s/" + series):
                    guest = browser.new_context(viewport={"width": w, "height": h}, has_touch=w<1024, locale="en-US", timezone_id="Asia/Kolkata", reduced_motion="reduce")
                    p = guest.new_page()
                    errors, writes = [], []
                    p.on("pageerror", lambda e: errors.append(str(e)))
                    p.on("request", lambda r: writes.append(r.url) if r.method not in ("GET", "HEAD") else None)
                    p.goto(origin + path + "?lang=en")
                    name = p.locator('input[name="name"]')
                    name.fill("Studio guest")
                    yes = p.get_by_role("radio", name="Yes", exact=True).first
                    yes.check()
                    zone = p.locator("#series-zone, #zone")
                    india = zone.locator('option[value="Asia/Kolkata"], option[value="Asia/Calcutta"]')
                    assert india.count() == 1 and india.first.get_attribute("value") == zone.input_value()
                    zone.select_option("America/New_York")
                    if path != "/s/" + series:
                        p.get_by_role("button", name="Results", exact=True).click()
                    language = p.locator("#language-switch")
                    language.click()
                    expect(p.locator("html")).to_have_attribute("lang", "zh-CN")
                    expect(language).to_be_focused()
                    if path != "/s/" + series:
                        expect(p.get_by_role("button", name="时段汇总")).to_have_attribute("aria-pressed", "true")
                        p.get_by_role("button", name="我的回应").click()
                    for lang, label in (("zh-CN", "可以"), ("en", "Yes")):
                        if lang == "en":
                            language.click()
                        expect(name).to_have_value("Studio guest")
                        expect(zone).to_have_value("America/New_York")
                        expect(p.get_by_role("radio", name=label, exact=True).first).to_be_checked()
                        expect(p.get_by_role("progressbar")).to_have_attribute("value", "1")
                        assert p.locator("html").get_attribute("lang") == lang
                        assert p.evaluate("document.documentElement.scrollWidth <= window.innerWidth")
                    assert not errors and not writes, (errors, writes)
                    assert "Studio guest" not in p.url
                    for store in ("localStorage", "sessionStorage", "history.state"):
                        assert "Studio guest" not in p.evaluate(f"JSON.stringify({store})")
                    p.get_by_role("link", name="RendeLoom home").first.click()
                    p.goto(origin + path)
                    expect(name).to_have_value("")
                    expect(p.get_by_role("progressbar")).to_have_attribute("value", "0")
                    guest.close()
                    print(f"{w}px {path.split('/')[1]} passed", flush=True)
            host.close()
            browser.close()
    finally:
        server.terminate()
        server.wait(timeout=10)
