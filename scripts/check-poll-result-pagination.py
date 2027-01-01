"""Exercise complete poll result browsing, keyboard navigation and confirmation."""
from datetime import datetime, timedelta, timezone
from pathlib import Path
from secrets import token_hex
from tempfile import TemporaryDirectory
import os
import shutil
import socket
import subprocess
import time
import urllib.request
from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[1]
CHROME = os.environ.get("CHROME_BIN") or shutil.which("chromium") or shutil.which("google-chrome")
PROFILES = ((320, 720), (834, 1194), (1440, 900))

def run(browser, origin, width, height, lang):
    settings = {"viewport":{"width":width,"height":height},"locale":"zh-CN" if lang=="zh" else "en-US",
                "has_touch":width<1000,"reduced_motion":"reduce","timezone_id":"Asia/Shanghai"}
    context, visitor = browser.new_context(**settings), browser.new_context(**settings)
    page, guest = context.new_page(), visitor.new_page()
    errors = []
    for p in (page, guest):
        p.on("pageerror",lambda error:errors.append(str(error)))
    def api(c, path, data=None, method="POST", status=200):
        headers={"Origin":origin}
        request = c.request.get(origin+path) if data is None else c.request.fetch(origin+path,method=method,headers=headers,data=data)
        assert request.status==status,(path,request.status,request.text())
        return request.json()
    email=token_hex(6)+"@example.test"
    person={"name":"Poll organizer","email":email,"password":"Calendar test case 478!"}
    api(context,"/api/auth/register",person,status=201)
    now=datetime.now(timezone.utc).replace(hour=10,minute=0,second=0,microsecond=0)
    starts=[(now+timedelta(days=i)).isoformat().replace("+00:00","Z") for i in range(7,39)]
    data=api(context,"/api/polls",{"title":"Studio meetings","timezone":"Asia/Shanghai","duration":45,"slots":starts},status=201)
    poll=data["poll"]; path="/api/polls/"+poll["id"]; url=origin+"/p/"+poll["id"]+"?lang="+lang
    assert page.goto(url).ok
    rows=page.locator(".rank-row")
    selector=page.locator("#poll-rank-page")
    order=page.locator("#poll-rank-order")
    def ids(target=page):
        return target.locator(".rank-row").evaluate_all("xs=>xs.map(x=>x.dataset.resultSlot)")
    chronological=[x["id"] for x in sorted(poll["slots"],key=lambda x:x["start"])]
    expect(rows).to_have_count(8)
    assert ids()==chronological[:8]
    assert order.count()==0 and page.locator(".rank-row .counts").count()==0
    # Jump to the final range, then opt into the complete list.
    selector.select_option("3")
    expect(rows).to_have_count(8)
    assert ids()==chronological[24:]
    expect(page.locator("#poll-rank-next")).to_be_disabled()
    selector.select_option("-1")
    expect(rows).to_have_count(32)
    assert ids()==chronological
    selector.select_option("0")
    expect(rows).to_have_count(8)
    # A genuine submitted ballot and required-attendee rule put the latest
    # dates at the head of the ranking, unlike chronological order.
    api(visitor,path)
    choices={slot:("yes" if i>=24 else "no" if i<16 else "maybe") for i,slot in enumerate(chronological)}
    api(visitor,path+"/ballot",{"name":"Required reader","choices":choices,"responseId":None},"PUT")
    person_id=api(context,path)["people"][0]["id"]
    api(context,path+"/people/"+person_id,{"required":True},"PUT")
    ranking=api(context,path)["ranking"]
    expected=[r["slotId"] for r in ranking]
    assert expected!=chronological and expected[0] in chronological[24:]
    page.locator("#refresh").click()
    expect(order).to_be_visible()
    assert ids()==expected[:8]
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    best=expected[0]
    assert page.locator("#poll-rank-best").count()==1
    # At a compact viewport the recommendation must be discoverable before
    # the repeated candidate records, rather than after the editing controls.
    assert page.locator(".poll-rank-best").evaluate("e=>e.getBoundingClientRect().top") < page.locator(".candidate-result-actions").evaluate("e=>e.getBoundingClientRect().top")
    if shot_dir:=os.environ.get("SCREENSHOT_DIR"):
        folder=Path(shot_dir);folder.mkdir(parents=True,exist_ok=True)
        page.evaluate("scrollTo(0,0)")
        page.screenshot(path=folder/f"poll-recommendation-{lang}-{width}.png")
    # Sort the whole result set, not just the current page.
    order.select_option("time")
    expect(order).to_be_focused()
    assert ids()==chronological[:8]
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    expect(page.locator(".rank-row").first.locator(".counts")).to_contain_text("不方便 1" if lang=="zh" else "No 1")
    page.locator("#poll-rank-best").press("Enter")
    expect(page.locator("#poll-rank-slot-"+best)).to_be_focused()
    expect(selector).to_have_value("3")
    assert ids()==chronological[24:]
    # Page navigation retains the true rank and complete, exact set of IDs.
    order.select_option("rank")
    expect(selector).to_have_value("0")
    assert ids()==expected[:8]
    seen=ids()
    for i in range(1,4):
        page.locator("#poll-rank-next").press("Enter")
        expect(selector).to_have_value(str(i))
        expect(page.locator("#poll-rank-range")).to_be_focused()
        seen+=ids()
    assert seen==expected and len(set(seen))==32
    assert page.locator(".choose-final").evaluate_all("xs=>xs.every(x=>x.getBoundingClientRect().height>=44)")
    expect(page.locator("#poll-rank-next")).to_be_disabled()
    page.locator("#poll-rank-prev").press("Enter")
    expect(selector).to_have_value("2")
    assert ids()==expected[16:24]
    selector.select_option("-1")
    expect(rows).to_have_count(32)
    assert ids()==expected
    selector.select_option("3")
    expect(rows).to_have_count(8)
    # After a weak-network refresh the existing page/order stays intact.
    page.route("**"+path,lambda route:route.abort(),times=1)
    page.locator("#refresh").click()
    expect(page.locator("#refresh")).to_be_enabled()
    assert ids()==expected[24:] and selector.input_value()=="3"
    # Switching between results and one's own response does not lose position.
    page.locator('[data-tab="vote"]').click()
    page.locator('[data-tab="results"]').click()
    expect(selector).to_have_value("3")
    # Browser-level reload and history keep the public display range.
    assert page.reload().ok
    expect(selector).to_have_value("3")
    assert page.locator('a[href="/dashboard"]').count()>0
    page.locator('a[href="/dashboard"]').first.click()
    page.wait_for_url("**/dashboard")
    page.go_back()
    expect(selector).to_have_value("3")
    # Language switching keeps the page and exact candidate IDs.
    page.locator("#language-switch").click()
    expect(page.locator("html")).to_have_attribute("lang","en" if lang=="zh" else "zh-CN")
    expect(selector).to_have_value("3")
    assert ids()==expected[24:]
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    # Participants find the same complete results without management controls.
    assert guest.goto(url).ok
    guest.locator('[data-tab="results"]').click()
    expect(guest.locator(".rank-row")).to_have_count(8)
    guest.locator("#poll-rank-page").select_option("-1")
    expect(guest.locator(".rank-row")).to_have_count(32)
    assert ids(guest)==expected and guest.locator(".choose-final").count()==0
    # A host can confirm an available candidate from a later page; the
    # existing confirmation dialog and final selection remain authoritative.
    if shot_dir:=os.environ.get("SCREENSHOT_DIR"):
        folder=Path(shot_dir);folder.mkdir(parents=True,exist_ok=True)
        page.locator(".rank-list").evaluate("e=>e.scrollIntoView({block:'start'})")
        page.screenshot(path=folder/f"poll-results-{lang}-{width}.png")
    # Choose the best time visible on page four of chronological order.
    order.select_option("time")
    page.locator("#poll-rank-best").click()
    btn=page.locator('.choose-final[data-slot="'+best+'"]')
    btn.click()
    dialog=page.locator("dialog[open]")
    expect(dialog).to_be_visible()
    dialog.locator('button[value="cancel"]').click()
    assert api(context,path)["poll"]["status"]=="open"
    btn.click()
    dialog.locator('button[value="ok"]').click()
    expect(page.locator(".final-banner")).to_be_visible()
    saved=api(context,path)["poll"]
    assert saved["finalSlotId"]==best and saved["status"]=="final"
    assert page.locator(".choose-final").count()==0
    # The public URL may be shared independently of browsing preferences.
    assert "pollResults" not in page.url
    # A concurrent organizer may shorten the candidate list. Refresh must
    # clamp the selected range instead of showing an empty/out-of-bounds page.
    shortened=api(context,"/api/polls",{"title":"Shortened poll","timezone":"UTC","duration":30,"slots":starts},status=201)["poll"]
    short_path="/api/polls/"+shortened["id"]
    page.goto(origin+"/p/"+shortened["id"]+"?lang="+lang)
    expect(selector).to_be_visible()
    selector.select_option("3")
    keep=[x["id"] for x in shortened["slots"][:7]]
    api(context,short_path+"/candidates",{"revision":shortened["candidateRevision"],"expectedAccount":api(context,"/api/me")["user"]["id"],
        "add":[],"remove":[x["id"] for x in shortened["slots"][7:]]},"PUT")
    page.locator("#refresh").click()
    expect(rows).to_have_count(7)
    assert selector.count()==0 and set(ids())==set(keep)
    # With no responses an organizer can still confirm, and no zero-count
    # placeholders or false recommendation are shown.
    assert page.locator(".rank-row .counts").count()==0 and page.locator("#poll-rank-best").count()==0
    choose=page.locator('.choose-final[data-slot="'+keep[-1]+'"]')
    choose.click()
    page.locator('dialog[open] button[value="ok"]').click()
    expect(page.locator(".final-banner")).to_be_visible()
    assert api(context,short_path)["poll"]["finalSlotId"]==keep[-1]
    # Old organizer view has no management powers after a different account
    # signs in. An open third poll starts fresh as a participant.
    open_poll=api(context,"/api/polls",{"title":"New account boundary","timezone":"UTC","duration":30,"slots":starts},status=201)["poll"]
    page.goto(origin+"/p/"+open_poll["id"]+"?lang="+lang)
    expect(selector).to_be_visible()
    selector.select_option("3")
    api(context,"/api/auth/register",{"name":"Another reader","email":token_hex(6)+"@example.test","password":"Calendar test alternative 729!"},status=201)
    page.reload()
    expect(page.locator('[data-tab="vote"]')).to_have_attribute("aria-pressed","true")
    assert page.locator(".choose-final").count()==0 and selector.count()==0
    page.locator('[data-tab="results"]').click()
    expect(selector).to_have_value("0")
    assert page.locator(".choose-final").count()==0
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    assert not errors,errors
    context.close()
    visitor.close()
    print(f"{lang}/{width}: all 32 ranked/chronological options, pagination, recommendation, required attendee, history, language, failed refresh, guest, range shrink, account change and confirmation verified.",flush=True)

if __name__=="__main__":
    assert CHROME,"Set CHROME_BIN to a Chromium browser."
    with TemporaryDirectory(prefix="rendeloom-poll-results-") as tmp:
        db=Path(tmp)/"app.sqlite"
        with socket.socket() as sock:
            sock.bind(("127.0.0.1",0));port=sock.getsockname()[1]
        origin=f"http://127.0.0.1:{port}"
        server=subprocess.Popen(["node","server/start.mjs"],cwd=ROOT,stdout=subprocess.DEVNULL,
            env={**os.environ,"HOST":"127.0.0.1","PORT":str(port),"PUBLIC_ORIGIN":origin,"DATABASE_PATH":str(db)})
        try:
            for _ in range(100):
                try: urllib.request.urlopen(origin+"/healthz",timeout=.4).close();break
                except OSError:time.sleep(.1)
            else:raise RuntimeError("Local service did not start.")
            with sync_playwright() as p:
                browser=p.chromium.launch(executable_path=CHROME)
                for lang in ("zh","en"):
                    for width,height in PROFILES:run(browser,origin,width,height,lang)
                browser.close()
        finally:
            server.terminate()
            server.wait(timeout=8)
