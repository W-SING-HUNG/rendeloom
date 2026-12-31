"""Verify first-use, populated and boundary states in the workspace."""
from pathlib import Path
from tempfile import TemporaryDirectory
from secrets import token_hex
from datetime import datetime, timezone
import os, shutil, socket, sqlite3, subprocess, time, urllib.request
from playwright.sync_api import sync_playwright, expect

root = Path(__file__).resolve().parents[1]
chrome = os.environ.get("CHROME_BIN") or shutil.which("chromium") or shutil.which("google-chrome")
if not chrome:
    raise SystemExit("Set CHROME_BIN to a Chromium executable.")
with TemporaryDirectory(prefix="rendeloom-lists-") as directory:
    db = Path(directory) / "workspace.sqlite"
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    origin = f"http://127.0.0.1:{port}"
    server = subprocess.Popen(["node", "server/start.mjs"], cwd=root, env={**os.environ, "HOST":"127.0.0.1", "PORT":str(port), "PUBLIC_ORIGIN":origin, "DATABASE_PATH":str(db)}, stdout=subprocess.DEVNULL)
    try:
        for _ in range(100):
            try:
                urllib.request.urlopen(origin+"/healthz", timeout=.3).close()
                break
            except OSError:
                time.sleep(.06)
        with sync_playwright() as p:
            browser = p.chromium.launch(executable_path=chrome)
            for width, height in ((390,844),(834,1194),(1440,900)):
                for lang in ("zh","en"):
                    ctx = browser.new_context(viewport={"width":width,"height":height},locale="zh-CN" if lang=="zh" else "en-US",has_touch=width<1000,reduced_motion="reduce")
                    page = ctx.new_page()
                    errors = []
                    page.on("pageerror", lambda e:errors.append(str(e)))
                    def post(path, data):
                        response = ctx.request.post(origin+path,data=data,headers={"Origin":origin})
                        assert response.ok,(response.status,response.text())
                        return response.json()
                    def visit(route):
                        assert page.goto(origin+"/"+route+"?lang="+lang,wait_until="networkidle").ok
                        page.locator("main h1").wait_for()
                        assert page.evaluate("document.documentElement.scrollWidth<=innerWidth+1")
                    def shot(name):
                        folder = os.environ.get("WORKSPACE_LIST_CAPTURES")
                        if folder:
                            Path(folder).mkdir(parents=True,exist_ok=True)
                            page.screenshot(path=str(Path(folder)/f"{width}-{lang}-{name}.png"),animations="disabled")
                    user = post("/api/auth/register", {"name":"Lin","email":token_hex(5)+"@example.test","password":"Group calendar for friends 324!"})["user"]["id"]
                    visit("inbox")
                    page.locator(".list-blank").wait_for()
                    shot("inbox")
                    old_refresh = page.locator("#inbox-refresh").element_handle()
                    old_refresh.click()
                    expect(page.locator("#inbox-refresh")).to_be_enabled()
                    assert not old_refresh.evaluate("e=>e.isConnected")
                    expect(page.locator("#inbox-error")).to_be_hidden()
                    expect(page.locator("#inbox-rows")).to_have_attribute("aria-busy","false")
                    page.locator(".list-blank").wait_for()
                    visit("workspaces")
                    form = page.locator("#team-create")
                    assert form.locator("input").bounding_box()["y"] + 44 < height
                    assert not page.locator(".team-first-space").count()
                    shot("workspaces")
                    page.locator("#team-find").click()
                    assert page.locator("#team-join input").evaluate("e=>e===document.activeElement")
                    form.locator("input").fill("Sunday readers")
                    form.locator("button").click()
                    page.wait_for_url("**/workspaces/*")
                    expect(page.locator("main h1")).to_have_text("Sunday readers")
                    expect(page.locator("#team-current-count")).to_have_text("0")
                    expect(page.locator("#team-archived-count")).to_have_text("0")
                    # A real in-app return from the created space, not a document
                    # replacement while that space is still fetching its data.
                    page.locator(".crumb a[href='/workspaces']").click()
                    expect(page.locator(".team-space").filter(has_text="Sunday readers")).to_have_count(1)
                    page.locator("#team-create-focus").click()
                    assert form.locator("input").evaluate("e=>e===document.activeElement")
                    visit("bookings")
                    assert page.locator(".list-blank").count()==1 and not page.locator(".booking-pages").count()
                    assert page.locator('main a[href="/appointment-types"]').count()==1
                    assert page.locator("#foot").evaluate("e=>e.getBoundingClientRect().bottom>=innerHeight-1")
                    shot("bookings")
                    page.locator('[data-book-status="cancelled"]').click()
                    expect(page.locator('[data-book-status="cancelled"]')).to_have_attribute("aria-pressed","true")
                    expected="取消" if lang=="zh" else "ancelled"
                    assert expected in page.locator(".list-blank h2").inner_text()
                    type_id=post("/api/appointment-types",{"title":"Peer review","duration":30,"step":15,"bufferBefore":0,"bufferAfter":0,"minNotice":0,"horizonDays":14,"dailyLimit":0,"active":True})["type"]["id"]
                    now=datetime.now(timezone.utc).isoformat()
                    def seed(start,count):
                        with sqlite3.connect(db) as sql:
                            for i in range(start,start+count):
                                t=int(datetime.now(timezone.utc).timestamp()*1000)+86400000+i*4000000
                                sql.execute("INSERT INTO bookings (id,type_id,owner_id,key_hash,title,timezone,start_ms,end_ms,busy_start,busy_end,guest_name,guest_contact,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",(token_hex(16),type_id,user,token_hex(24),"Session "+str(i),"UTC",t,t+1800000,t,t+1800000,"Reader","reader@example.test",now))
                    seed(0,50)
                    visit("bookings")
                    assert page.locator(".work-list-row").count()==50 and not page.locator(".booking-pages").count()
                    seed(50,1)
                    visit("bookings")
                    assert page.locator("#next-bookings").is_enabled()
                    page.locator("#next-bookings").focus()
                    page.keyboard.press("Enter")
                    expect(page.locator(".work-list-row")).to_have_count(1)
                    assert page.locator(".work-list-row").inner_text().startswith("Session 50")
                    assert page.locator("#next-bookings").is_disabled()
                    assert page.locator("#prev-bookings").evaluate("e=>e===document.activeElement")
                    page.keyboard.press("Enter")
                    expect(page.locator(".work-list-row")).to_have_count(50)
                    assert page.locator("#next-bookings").evaluate("e=>e===document.activeElement")
                    # Deliberately leave a refreshing notification view before its
                    # request finishes, through the site's own navigation.
                    for endpoint,cancel in (("inbox?limit=30",False),("inbox?limit=30",True),("me",False),("me",True)):
                        visit("inbox")
                        held = []
                        pattern = "**/api/"+endpoint
                        def hold(route):
                            if not held: held.append(route)
                            else: route.continue_()
                        page.route(pattern,hold)
                        with page.expect_request(lambda r: r.url.endswith("/api/"+endpoint)):
                            page.locator("#inbox-refresh").click()
                        expect(page.locator("#inbox-rows")).to_have_attribute("aria-busy","true")
                        if width<=900:
                            page.locator("#workspace-menu").click()
                        page.locator("#app-navigation a[href='/workspaces']").click()
                        expect(page.locator(".team-space").filter(has_text="Sunday readers")).to_have_count(1)
                        assert len(held)==1
                        # Exercise both a late response and a network cancellation of
                        # the abandoned view; neither should repaint the new page.
                        event = "requestfailed" if cancel else "requestfinished"
                        with page.expect_event(event,lambda r:r.url.endswith("/api/"+endpoint)):
                            if cancel: held[0].abort("aborted")
                            else: held[0].continue_()
                        page.unroute(pattern,hold)
                        # Give response handlers a rendering turn without relying on
                        # a fixed sleep; then the same verified account must remain.
                        page.evaluate("()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))")
                        expect(page.locator("main")).to_have_attribute("aria-busy","false")
                        expect(page.locator("#account-check")).to_have_count(0)
                        expect(page.locator(".team-space").filter(has_text="Sunday readers")).to_be_visible()
                        assert "/workspaces" in page.url
                    assert not errors,errors
                    print(width,lang,"empty, create/join, 0/50/51 pagination and late/cancelled responses: pass",flush=True)
                    ctx.close()
            browser.close()
    finally:
        server.terminate()
        server.wait(timeout=5)
