"""Check the production pages with Chromium at phone, tablet and desktop widths.

Requires Python 3.10+, Playwright and an installed Chrome/Chromium browser.
CHROME_BIN may point to a Chrome executable. Only a local ephemeral database
and test server are used; no public deployment or user accounts are contacted.
"""

from datetime import date, datetime, timedelta, timezone
from secrets import token_hex
import os
import shutil
import socket
import subprocess
import tempfile
import time
import urllib.request
from pathlib import Path
from playwright.sync_api import sync_playwright
from booking_picker_test import api_starts, inventory, show_start

ROOT = Path(__file__).resolve().parents[1]
PAGES = ("/", "/guide", "/privacy", "/terms", "/opensource", "/login", "/register", "/recover", "/demo")
WIDTHS = (320, 375, 768, 1440)
PRIVATE_PAGES = (
    ("/dashboard", "我的邀约"), ("/new", "发起一个邀约"),
    ("/series", "多次相聚，一次敲定"), ("/series/new", "把接下来几次都约好"),
    ("/calendar", "我的日历"), ("/availability", "可用时间"),
    ("/appointment-types", "预约链接"), ("/bookings", "预约记录"),
    ("/account", "账户设置"), ("/workspaces", "团队空间"),
    ("/busy", "私人忙时段"), ("/inbox", "站内通知"),
)
chrome = os.environ.get("CHROME_BIN") or shutil.which("google-chrome") or shutil.which("chromium")
if not chrome:
    raise SystemExit("Set CHROME_BIN to an installed Chrome/Chromium executable.")
with tempfile.TemporaryDirectory(prefix="rendeloom-browser-") as directory:
    with socket.socket() as port_selector:
        port_selector.bind(("127.0.0.1", 0))
        port = port_selector.getsockname()[1]
    local = f"http://127.0.0.1:{port}"
    env = {**os.environ, "HOST": "127.0.0.1", "PORT": str(port),
           "DATABASE_PATH": str(Path(directory) / "test.sqlite"), "PUBLIC_ORIGIN": local}
    server = subprocess.Popen(["node", "server/start.mjs"], cwd=ROOT, env=env)
    try:
        for _ in range(100):
            try:
                with urllib.request.urlopen(local + "/healthz", timeout=1) as r:
                    if r.status == 200:
                        break
            except OSError:
                time.sleep(.1)
        else:
            raise RuntimeError("Local application failed to become healthy")
        with sync_playwright() as driver:
            browser = driver.chromium.launch(executable_path=chrome, headless=True)
            for width in WIDTHS:
                context = browser.new_context(
                    viewport={"width": width, "height": 840}, locale="zh-CN", timezone_id="Asia/Shanghai",
                    reduced_motion="reduce", has_touch=width < 768, device_scale_factor=1)
                page = context.new_page()
                errors = []
                page.on("pageerror", lambda exc: errors.append(str(exc)))
                def check_layout(route, active_page=page):
                    actual, content = active_page.evaluate("() => [document.documentElement.clientWidth,document.documentElement.scrollWidth]")
                    assert actual <= width and content <= actual + 1, (width,route,"overflow",actual,content)
                    assert not errors, (width,route,errors)
                def check(route, title=None, active_page=page):
                    response = active_page.goto(local + route, wait_until="networkidle")
                    assert response and response.ok, (width,route,"HTTP")
                    heading = active_page.get_by_role("heading", level=1)
                    heading.wait_for(state="visible")
                    assert heading.count() == 1, (width,route,"heading")
                    if title:
                        assert title in heading.inner_text(), (width,route,heading.inner_text())
                    check_layout(route, active_page)
                for route in PAGES:
                    check(route)
                    if route == "/":
                        page.keyboard.press("Tab")
                        skip = page.locator("a.skip")
                        assert skip.evaluate("(el) => el===document.activeElement"), (width,route,"first Tab must offer bypass")
                        page.keyboard.press("Enter")
                        assert page.evaluate("() => !!document.activeElement.closest('main')"), (width,route,"bypass link")
                    if route == "/demo":
                        page.get_by_text("对照我的日历",exact=True).click()
                        page.get_by_role("button",name="用示例日历试试").click()
                        page.get_by_text("撞期",exact=True).wait_for(state="visible")
                        assert not page.get_by_role("radio", checked=True).count(), (width,route,"automatic ballot")
                # Exercise protected views with a clean, local synthetic account. Request
                # fixtures through the real HTTP API and render through a real browser.
                request = context.request
                def submit(path, data, method="POST"):
                    reply = request.fetch(local + path, method=method, data=data,
                                          headers={"Origin": local, "Content-Type":"application/json"})
                    assert reply.ok, (width, path, reply.status, reply.text()[:200])
                    return reply.json()
                signup = submit("/api/auth/register", {"name":"示例组织者", "email":f"layout-{width}@example.test", "password":"Viewport-Sample_98"})
                assert signup["user"]
                team = submit("/api/workspaces", {"name":"示例团队"})["workspace"]
                invitation = submit("/api/workspaces/"+team["id"]+"/invites", {"role":"viewer"})
                instant = datetime.now(timezone.utc) + timedelta(days=4)
                times = [(instant+timedelta(days=i)).isoformat(timespec="seconds").replace("+00:00","Z") for i in range(3)]
                common = {"timezone":"UTC", "duration":30, "slots":times, "workspaceId":team["id"]}
                poll = submit("/api/polls", dict(common, title="示例多人活动"))["poll"]
                series = submit("/api/series", dict(common, title="示例系列活动",sessionCount=2))
                schedule = submit("/api/availability", {"timezone":"UTC", "weekly":[[["00:00","24:00"]]]*7,
                                     "exceptions":[], "version":0}, method="PUT")["schedule"]
                appointment = submit("/api/appointment-types", {"title":"示例预约", "description":"", "location":"",
                    "duration":30, "step":15, "bufferBefore":0, "bufferAfter":0, "minNotice":0, "horizonDays":14, "dailyLimit":0, "active":True})["type"]
                appointment_url="/api/book/"+appointment["id"]
                date_str=(datetime.now(timezone.utc)+timedelta(days=2)).date().isoformat()
                slots=request.get(local+appointment_url+"?from="+date_str+"&days=1").json()["slots"]
                assert slots, "fixture has no available times"
                key=token_hex(32)
                booking=submit(appointment_url, {"start":slots[0]["start"], "name":"示例来宾", "contact":"visitor@example.test","note":"","key":key})["booking"]
                # A real busy block in the next day creates calendar data without using
                # personal information or a fixed date which eventually expires.
                busy_date=(datetime.now(timezone.utc)+timedelta(days=3)).date().isoformat()
                busy=submit("/api/busy-blocks", {"title":"私人安排示例","timezone":"UTC",
                    "start":busy_date+"T12:00:00.000Z","end":busy_date+"T13:00:00.000Z",
                    "repeatWeeks":1,"repeatCount":1})["block"]
                assert busy["id"]
                for route,title in PRIVATE_PAGES + (
                    ("/workspaces/"+team["id"],"示例团队"), ("/p/"+poll["id"],"示例多人活动"),
                    ("/s/"+series["id"],"示例系列活动"),
                    ("/book/"+appointment["id"],"示例预约")
                ):
                    check(route,title)
                # The actual manager controls pause and archive without changing a public link.
                check("/p/"+poll["id"],"示例多人活动")
                page.get_by_role("button",name="管理",exact=True).click()
                page.get_by_role("checkbox",name="暂停收集回应").check()
                page.get_by_role("button",name="保存回应设置").click()
                page.get_by_text("回应设置已保存",exact=True).wait_for(state="visible")
                assert page.get_by_role("checkbox",name="暂停收集回应").is_checked()
                page.get_by_role("button",name="归档活动",exact=True).click()
                d=page.get_by_role("dialog",name="归档活动？")
                d.wait_for()
                assert d.evaluate("(e) => e.contains(document.activeElement)"), (width,"archive modal focus")
                check_layout("archive confirmation")
                d.get_by_role("button",name="归档",exact=True).click()
                page.get_by_role("button",name="恢复到工作台",exact=True).wait_for(state="visible")
                page.get_by_role("button",name="复制安排",exact=True).click()
                copy_dialog=page.get_by_role("dialog",name="复制安排")
                copy_dialog.wait_for()
                copy_dialog.get_by_label("新第一个候选日期").fill((datetime.now(timezone.utc)+timedelta(days=6)).date().isoformat())
                check_layout("duplicate dialog")
                copy_dialog.get_by_role("button",name="创建新安排").click()
                page.wait_for_url(lambda url: "/p/" in url and not url.endswith("/p/"+poll["id"]))
                page.get_by_role("heading",name="示例多人活动",exact=True).wait_for()
                check_layout("copied poll")
                # Notifications include the committed changes and the actual read control.
                check("/inbox","站内通知")
                page.get_by_role("button",name="全部标为已读",exact=True).click()
                page.get_by_text("0 条未读",exact=True).wait_for()
                assert page.get_by_role("button",name="全部标为已读",exact=True).is_disabled()
                assert page.locator("#inbox-refresh").evaluate("(e) => e===document.activeElement")
                # The invitation and private booking key also work without an account.
                guest = browser.new_context(viewport={"width":width,"height":840},locale="zh-CN",
                        timezone_id="Asia/Shanghai",reduced_motion="reduce",has_touch=width<768)
                guest_page=guest.new_page()
                guest_page.on("pageerror", lambda exc: errors.append(str(exc)))
                check("/join/"+invitation["token"],"示例团队",guest_page)
                check("/book/"+appointment["id"],"示例预约",guest_page)
                check("/p/"+poll["id"],"示例多人活动",guest_page)
                guest_page.locator(".lifecycle-banner").get_by_text("回应已关闭",exact=True).wait_for()
                assert not guest_page.get_by_role("button",name="提交回应").count()
                check("/booking/"+booking["id"]+"#key="+key,"示例预约",guest_page)
                guest_page.get_by_role("button",name="改期",exact=True).click()
                guest_page.get_by_role("heading",name="选择新的预约时间").wait_for()
                day=guest_page.locator('[data-move-day][aria-pressed=true]');day.wait_for()
                day_id=day.get_attribute("data-move-day");day.click()
                options=guest.request.post(local+"/api/bookings/"+booking["id"]+"/options",data={"key":key,"from":day_id,"days":1},headers={"Origin":local,"Content-Type":"application/json"})
                assert options.ok,(width,"reschedule options",options.status)
                actual=sorted(x["start"] for x in options.json()["slots"] if x["date"]==day_id and x["start"]!=booking["start"])
                assert actual
                mapping=inventory(guest_page,actual,"data-move-slot")
                new_start=actual[0];choose=show_start(guest_page,mapping,new_start,"data-move-slot")
                assert new_start != booking["start"]
                choose.click()
                check_layout("booking move",guest_page)
                guest_page.get_by_role("button",name="确认改期",exact=True).click()
                confirm=guest_page.get_by_role("dialog",name="确认改期？")
                confirm.wait_for()
                check_layout("booking move confirmation",guest_page)
                # Record the live-region mutation from the start of the real write.
                # The notice is intentionally transient, so a later polling assertion
                # alone could miss it on a busy runner even after a successful update.
                guest_page.evaluate("""() => {
                    const toast = document.querySelector('#toast');
                    window.bookingNotices = [];
                    new MutationObserver(() => {
                        if (toast.textContent) window.bookingNotices.push(toast.textContent.trim());
                    }).observe(toast, {childList:true, characterData:true, subtree:true});
                }""")
                with guest_page.expect_response(lambda reply: reply.request.method == "POST" and
                        reply.url.endswith("/api/bookings/"+booking["id"]+"/reschedule")) as response:
                    confirm.get_by_role("button",name="确认改期",exact=True).click()
                assert response.value.ok, (width,"reschedule HTTP",response.value.status)
                receipt=guest_page.locator("#download-booking")
                receipt.wait_for(state="visible")
                guest_page.wait_for_function("(notice) => window.bookingNotices.includes(notice)",
                        arg="预约已改期，请通知对方并重新下载日历")
                assert guest_page.locator(".receipt-mark").count() == 1
                assert receipt.evaluate("(e) => e===document.activeElement")
                assert not guest_page.get_by_role("heading",name="选择新的预约时间").count()
                changed=request.get(local+"/api/bookings/"+booking["id"]).json()["booking"]
                assert changed["start"] == new_start and changed["sequence"] == 1
                assert changed["id"] == booking["id"]
                check_layout("updated receipt",guest_page)
                guest.close()
                print(f"{width}px: responsive public/private pages, keyboard bypass, calendar preview, lifecycle, notifications and booking reschedule passed.")
                context.close()
            browser.close()
    finally:
        server.terminate()
        try:
            server.wait(timeout=6)
        except subprocess.TimeoutExpired:
            server.kill()
            server.wait()
