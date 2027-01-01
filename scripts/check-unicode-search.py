"""Verify canonically equivalent searches through the actual booking and activity pages."""
from datetime import datetime,timedelta,timezone
from pathlib import Path
from secrets import token_hex
from urllib.parse import urlsplit,parse_qs
import json,os,runpy,unicodedata
from playwright.sync_api import sync_playwright,expect

helper=runpy.run_path(str(Path(__file__).with_name("check-invitation-account-scope.py")))
service=helper["service"]
ENGINE=os.getenv("RL_BROWSER","chromium")
NFC=lambda s:unicodedata.normalize("NFC",s)

def context(browser,size,lang):
    return browser.new_context(viewport={"width":size[0],"height":size[1]},locale="zh-CN" if lang=="zh" else "en-US",
        timezone_id="UTC",has_touch=size[0]<1000,reduced_motion="reduce")

def run(browser,origin,size,lang):
    owner=context(browser,size,lang);other=context(browser,size,lang);guest=context(browser,size,lang)
    try:
        _,owner_id=helper["register"](owner,origin,"Mina")
        _,other_id=helper["register"](other,origin,"Other organizer")
        schedule=helper["send"](owner,origin,"/api/availability",method="GET")["schedule"]
        helper["send"](owner,origin,"/api/availability",{"timezone":"UTC","weekly":[[["08:00","18:00"]] for _ in range(7)],
            "exceptions":[],"version":schedule["version"]},"PUT")
        label="Café consultation"
        type_id=helper["send"](owner,origin,"/api/appointment-types",{"title":"Cafe\u0301 consultation","duration":30,"step":30,
            "bufferBefore":0,"bufferAfter":0,"minNotice":0,"horizonDays":30,"dailyLimit":0,"active":True})["type"]["id"]
        day=(datetime.now(timezone.utc)+timedelta(days=3)).replace(hour=9,minute=0,second=0,microsecond=0)
        name="E\u0301lodie"
        contact="man\u0303ana+55%_desk@example.test"
        first=helper["send"](guest,origin,"/api/book/"+type_id,{"start":day.isoformat(timespec="milliseconds").replace("+00:00","Z"),"name":name,"contact":contact,
            "note":"Private message","key":token_hex(32)})["booking"]
        second=helper["send"](guest,origin,"/api/book/"+type_id,{"start":(day+timedelta(hours=1)).isoformat(timespec="milliseconds").replace("+00:00","Z"),
            "name":"Ordinary visitor","contact":"ordinary@example.test","note":"","key":token_hex(32)})["booking"]
        assert first["name"]==NFC(name) and first["contact"]==NFC(contact)
        p=owner.new_page();p.set_default_timeout(12000);errors=[];reads=[]
        p.on("pageerror",lambda e:errors.append(str(e)))
        p.on("request",lambda req:reads.append((req.method,req.url)))
        p.goto(origin+"/bookings?lang="+lang,wait_until="networkidle")
        rows=p.locator(".work-list-row")
        expect(rows).to_have_count(2)
        query=p.locator("#booking-guest-query")
        assert query.get_attribute("maxlength")=="128"
        def search(term,expected):
            query.fill(term)
            with p.expect_response(lambda r:urlsplit(r.url).path=="/api/bookings" and r.request.method=="POST" and r.ok) as got:
                query.press("Enter")
            response=got.value
            raw=" ".join(term.split())
            assert response.request.post_data_json=={"guestSearch":raw}
            assert response.request.headers.get("x-rl-expected-account")==owner_id
            assert response.headers.get("cache-control")=="no-store"
            assert set(parse_qs(urlsplit(response.request.url).query))<= {"view","limit","asOf","typeId","from","to","timezone","cursor"}
            assert [b["id"] for b in response.json()["bookings"]]==expected
            expect(rows).to_have_count(len(expected));expect(query).to_have_value(raw)
            assert [link.get_attribute("href") for link in rows.locator("a").all()]==["/booking/"+id for id in expected]
            assert p.evaluate("""needle=>![location.href,JSON.stringify(history.state),JSON.stringify(localStorage),JSON.stringify(sessionStorage)].some(s=>s?.includes(needle))""",raw)
        search(NFC(name),[first["id"]])
        search(name,[first["id"]])
        search(contact,[first["id"]])
        search("Elodie",[])
        # Preserve original 128-unit input, even if NFC expands the result.
        boundary="\u0344"*128
        assert len(boundary)==128 and len(NFC(boundary))==256
        search(boundary,[])
        term=name+"　man\u0303ana+55%_desk"
        raw=" ".join(term.split())
        search(term,[first["id"]])
        trigger=p.locator("#booking-report")
        # The report uses the same applied raw search, not the unsaved draft.
        query.fill("not-applied")
        with p.expect_response(lambda r:urlsplit(r.url).path=="/api/bookings/report" and r.request.method=="POST" and r.ok) as got:
            trigger.click()
        r=got.value;report=r.json()
        assert r.request.post_data_json=={"guestSearch":raw} and r.request.headers.get("x-rl-expected-account")==owner_id
        assert r.headers.get("cache-control")=="no-store"
        assert report["totals"]["total"]==1 and report["groups"][0]["total"]==1
        assert report["groups"][0]["title"]==label
        for secret in (name,NFC(name),contact,NFC(contact),"Private message",raw,first["id"],second["id"],other_id):
            assert secret not in json.dumps(report,ensure_ascii=False)
        dialog=p.locator(".booking-report-dialog");expect(dialog.locator(".booking-report-total strong")).to_have_text("1")
        expect(dialog.locator("[data-report-download]")).to_be_enabled()
        # Existing local report type search already uses canonical equivalence.
        dialog.locator('[data-report-view="types"]').click()
        dialog.locator("[data-report-type-query]").fill("Cafe\u0301")
        expect(dialog.locator(".booking-report-types li")).to_have_count(1)
        expect(dialog.locator(".booking-report-types")).to_contain_text(label)
        assert dialog.evaluate("e=>e.scrollWidth<=e.clientWidth+1&&e.getBoundingClientRect().width<=innerWidth+1")
        assert NFC(contact) not in dialog.inner_text()
        dialog.locator("[data-report-close]").click();expect(dialog).to_have_count(0);expect(trigger).to_be_focused()
        assert not any(method in ("PUT","DELETE") or (method=="POST" and urlsplit(url).path not in ("/api/bookings","/api/bookings/report")) for method,url in reads)
        # The same query in a different account finds no private booking.
        q=other.new_page();q.goto(origin+"/bookings?lang="+lang,wait_until="networkidle")
        expect(q.locator(".list-blank")).to_be_visible()
        q.locator("#booking-guest-query").fill(name)
        with q.expect_response(lambda r:urlsplit(r.url).path=="/api/bookings" and r.request.method=="POST" and r.ok) as got:
            q.locator("#booking-guest-query").press("Enter")
        assert got.value.json()["bookings"]==[]
        assert got.value.request.headers.get("x-rl-expected-account")==other_id
        expect(q.locator(".work-list-row")).to_have_count(0)
        q.close()
        # The invitation and series pages search their already-authorized list
        # without replacing entered text or broadening distinct spellings.
        for kind,route,selector in (("polls","/dashboard","#search"),("series","/series","#series-search")):
            for title in ("Cafe\u0301 studies","Plain study"):
                payload={"title":title,"timezone":"UTC","duration":30,"slots":[(day+timedelta(days=i)).isoformat() for i in range(3)]}
                if kind=="series":payload["sessionCount"]=2
                helper["send"](owner,origin,"/api/"+kind,payload,"POST")
            authorized=helper["send"](owner,origin,"/api/"+kind,method="GET")[kind]
            assert sorted(item["title"] for item in authorized)==["Café studies","Plain study"]
            p.goto(origin+route+"?lang="+lang,wait_until="networkidle")
            titles=p.locator(".activity-list-row .tile-main > .activity-row-heading > strong")
            expect(titles).to_have_count(2)
            field=p.locator(selector)
            count_before=len(reads)
            for typed,wanted in (("Café",1),("Cafe\u0301",1),("CAFÉ",1),("Cafe",0),("Ｃａｆé",0),("Plain",1),("",2)):
                field.fill(typed);expect(titles).to_have_count(wanted);expect(field).to_have_value(typed)
                if typed in ("Café","Cafe\u0301","CAFÉ"):expect(titles).to_have_text(["Café studies"])
            assert len(reads)==count_before
            assert p.evaluate("()=>document.documentElement.scrollWidth<=innerWidth+1")
            q=other.new_page();q.goto(origin+route+"?lang="+lang,wait_until="networkidle")
            expect(q.locator(".activity-list-row")).to_have_count(0);q.close()
        assert not errors,errors
        print(f"{ENGINE} {lang} {size[0]}: guest name/contact NFC, raw bounds, identical list/report scope, private account isolation, group/series title equivalence PASS",flush=True)
    finally:owner.close();other.close();guest.close()

if __name__=="__main__":
    with sync_playwright() as playwright:
        browser=getattr(playwright,ENGINE).launch(executable_path=service["CHROME"] if ENGINE=="chromium" else None)
        try:
            for size in ((320,720),(834,1194),(1440,900)):
                for lang in ("zh","en"):
                    with service["application"]() as origin:run(browser,origin,size,lang)
        finally:browser.close()
