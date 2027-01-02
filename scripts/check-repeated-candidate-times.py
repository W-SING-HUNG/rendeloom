"""Exercise two real instants that share a clock label, through voting and export."""
from datetime import datetime, timedelta, timezone
from pathlib import Path
from secrets import token_hex
from zoneinfo import ZoneInfo
import os, re, runpy, shutil
from playwright.sync_api import expect, sync_playwright

service = runpy.run_path(str(Path(__file__).with_name("check-account-entry.py")))
ENGINE = os.getenv("RL_BROWSER", "chromium")
BINARY = os.getenv("BROWSER_BIN") or (os.getenv("CHROME_BIN") or shutil.which("chromium") if ENGINE == "chromium" else None)
ZONES = ("Australia/Lord_Howe", "America/New_York")
def fold(zone):
    now = datetime.now(timezone.utc)
    for year in (now.year, now.year+1):
        month = 4 if zone == ZONES[0] else 11
        local = datetime(year, month, 1)
        local += timedelta(days=(6-local.weekday())%7, hours=1, minutes=45 if month==4 else 30)
        first, second = (local.replace(tzinfo=ZoneInfo(zone), fold=k).astimezone(timezone.utc) for k in (0,1))
        if first > now+timedelta(days=2):
            assert (second-first).total_seconds() == (1800 if month==4 else 3600)
            return first, second
    raise AssertionError("No future fold")

def api(ctx, origin, path, method="GET", data=None, status=200):
    r = ctx.request.fetch(origin+path, method=method, headers={"Origin":origin}, data=data)
    assert r.status == status, (path, r.status, r.text())
    return r.json()
def iso(d):
    return d.strftime("%Y-%m-%dT%H:%M:%SZ")
def check_text(label, offset):
    label = label.replace("−","-").replace("UTC","GMT").replace("\u200e","")
    return re.search(r"GMT"+re.escape(offset)+r"(?![:\d])", label) if offset else not re.search(r"GMT[+-]",label)


def compare_local_file(page, moments, first, second, offsets, zone, lang, width, kind, observed):
    """A private file must label the same instant as the ballot, without voting."""
    details=page.locator(".busy-calendar")
    summary=details.locator("summary")
    summary.focus()
    summary.press("Enter")
    picker=details.locator('input[type=file]')
    expect(picker).to_be_visible()
    picker.focus()
    expect(picker).to_be_focused()
    before=page.locator('input[type=radio]:checked').evaluate_all("(items) => items.map(el => [el.name,el.value])")
    token="private-"+token_hex(12)
    stamp=lambda value:value.strftime("%Y%m%dT%H%M%SZ")
    text="\r\n".join(("BEGIN:VCALENDAR","VERSION:2.0","BEGIN:VEVENT","UID:"+token,
        "DTSTART:"+stamp(first),"DTEND:"+stamp(first+timedelta(minutes=15)),"SUMMARY:"+token,
        "END:VEVENT","END:VCALENDAR",""))
    writes=[]
    def observe(request):
        if request.method not in ("GET","HEAD") or token in request.url or token in (request.post_data or ""):
            writes.append((request.method, request.resource_type))
    page.context.on("request",observe)
    try:
        picker.set_input_files({"name":token+".ics","mimeType":"text/calendar","buffer":text.encode()})
        result=details.locator(".busy-results li")
        expect(result).to_have_count(len(moments))
        for row,instant in zip(result.all(),moments):
            status="busy" if instant==first else "clear"
            expect(row).to_have_attribute("data-status",status)
            expect(row.locator("strong")).to_have_text(
                {"busy":"Conflict","clear":"No known conflict"}[status] if lang=="en" else
                {"busy":"撞期","clear":"未发现重叠"}[status])
            label=row.locator("span").inner_text()
            offset=offsets[0] if instant==first else offsets[1] if instant==second else None
            local_clock=instant.astimezone(ZoneInfo(zone)).strftime("%H:%M")
            observed.append((kind+" file: "+status, label, local_clock in label and bool(check_text(label,offset))))
        expect(picker).to_be_focused()
        assert page.locator('input[type=radio]:checked').evaluate_all("(items) => items.map(el => [el.name,el.value])")==before
        assert not writes and token not in details.locator(".busy-results").inner_text()
        assert page.evaluate("document.documentElement.scrollWidth<=innerWidth")
        folder=os.getenv("RL_FOLD_SHOTS")
        if folder:
            dest=Path(folder);dest.mkdir(parents=True,exist_ok=True)
            details.locator(".busy-results").screenshot(path=dest/f"{ENGINE}-{lang}-{width}-{kind}-file.png")
    finally:
        page.context.remove_listener("request",observe)

def run(browser, origin, lang, width, height, zone, single=False):
    first, second = fold(zone)
    firstoff, secondoff = ("+11", "+10:30") if zone == ZONES[0] else ("-4","-5")
    host, guest = (browser.new_context(viewport={"width":width,"height":height}, has_touch=width<1000,
        locale="en-US" if lang=="en" else "zh-CN", timezone_id=zone, reduced_motion="reduce") for _ in range(2))
    try:
        observed = []
        def label(stage, node, offset):
            value=node.inner_text()
            expected_time=second.astimezone(ZoneInfo(zone if offset else "Asia/Shanghai")).strftime("%H:%M")
            observed.append((stage, value, bool(check_text(value,offset)) and expected_time in value))
        api(host,origin,"/api/auth/register","POST",{"name":"Calendar organizer","email":token_hex(8)+"@example.test","password":"Quiet River Field 481!"},201)
        days = [first-timedelta(days=2)+timedelta(hours=i) for i in range(7)]
        if single: days=[second+timedelta(days=1)]
        starts = [iso(t) for t in days+([second] if single else [first,second])]
        poll = api(host,origin,"/api/polls","POST",{"title":"Choose a meeting time","timezone":zone,"duration":15,"slots":starts},201)["poll"]
        slots = {datetime.fromisoformat(s["start"]):s["id"] for s in poll["slots"]}
        win=slots[second];path="/api/polls/"+poll["id"];link=origin+"/p/"+poll["id"]+"?lang="+lang
        h,g=host.new_page(),guest.new_page()
        errors=[]
        for page in (h,g):page.on("pageerror",lambda error:errors.append(str(error)))
        assert g.goto(link).ok
        form=g.locator('form:has(input[name=name])')
        form.locator("input[name=name]").fill("A participant")
        for moment, sid in slots.items():
            choice="yes" if sid==win else "no"
            radio=form.locator('input[name="s:'+sid+'"][value="'+choice+'"]')
            if moment in (first,second):
                row=radio.locator("xpath=ancestor::fieldset[1]")
                label("ballot", row.locator(".vote-matrix-when small"),secondoff if sid==win else firstoff)
                legend=row.locator("legend").text_content()
                expect(row).to_have_accessible_name(legend)
                observed.append(("ballot accessible name",legend,bool(check_text(legend,secondoff if sid==win else firstoff))))
            radio.check()
        compare_local_file(g,sorted(slots),first,second,(firstoff,secondoff),zone,lang,width,"poll",observed)
        assert not api(guest,origin,path)["mine"]
        with g.expect_response(lambda r:r.url.endswith("/ballot") and r.request.method=="PUT" and r.ok):
            form.locator("button[type=submit]").click()
        assert api(guest,origin,path)["mine"]["choices"][win]=="yes"
        assert h.goto(link).ok
        if not single:
            best=h.locator(".poll-rank-best strong")
            label("recommendation",best,secondoff)
            h.locator("#poll-rank-order").select_option("time")
            label("chronological row on page 1",h.locator("#poll-rank-slot-"+slots[first]),firstoff)
            h.locator("#poll-rank-best").press("Enter")
            expect(h.locator("#poll-rank-page")).to_have_value("1")
            expect(h.locator("#poll-rank-slot-"+win)).to_be_focused()
        winner=h.locator("#poll-rank-slot-"+win)
        label("organizer row",winner,secondoff)
        confirm=h.locator('.choose-final[data-slot="'+win+'"]')
        expect(confirm).to_have_accessible_description(winner.inner_text())
        if not single:
            expect(h.locator("#poll-rank-best")).to_have_accessible_description(best.inner_text())
        g.locator('[data-tab="results"]').click()
        label("participant row",g.locator("#poll-rank-slot-"+win),secondoff)
        assert g.locator(".choose-final").count()==0
        # A non-repeating display zone must remain compact.
        h.locator("#zone").select_option("Asia/Shanghai")
        label("Shanghai row",h.locator("#poll-rank-slot-"+win),None)
        h.locator("#zone").select_option(zone)
        if not single:
            # Each occurrence is a separate non-overlapping series session.
            create=api(host,origin,"/api/series","POST",{"title":"Two short sessions","timezone":zone,"duration":15,
                "sessionCount":2,"slots":[iso(first),iso(second),iso(second+timedelta(days=1))]},201)
            spath="/api/series/"+create["id"]
            record=api(guest,origin,spath)["series"]
            votes={s["id"]:("yes" if datetime.fromisoformat(s["start"]) in (first,second) else "no") for s in record["slots"]}
            api(guest,origin,spath+"/ballot","PUT",{"name":"A participant","choices":votes,"responseId":None})
            sp=guest.new_page()
            assert sp.goto(origin+"/s/"+create["id"]+"?lang="+lang).ok
            sessions=sp.locator(".series-sessions .series-session strong")
            expect(sessions).to_have_count(2)
            label("series first",sessions.nth(0),firstoff)
            label("series second",sessions.nth(1),secondoff)
            compare_local_file(sp,[datetime.fromisoformat(s["start"]) for s in record["slots"]],
                first,second,(firstoff,secondoff),zone,lang,width,"series",observed)
            assert api(guest,origin,spath)["mine"]["choices"]==votes
            sp.close()
        h.locator('.choose-final[data-slot="'+win+'"]').click()
        dialog=h.locator("dialog[open]")
        label("confirmation",dialog,secondoff)
        dialog.locator('button[value="cancel"]').click()
        assert api(host,origin,path)["poll"]["status"]=="open"
        h.locator('.choose-final[data-slot="'+win+'"]').click()
        h.locator('dialog[open] button[value="ok"]').click()
        label("final choice",h.locator(".final-banner strong"),secondoff)
        assert api(host,origin,path)["poll"]["finalSlotId"]==win
        assert g.reload().ok
        g.locator('[data-tab="vote"]').click()
        readonly=g.locator(".lifecycle-readonly li")
        label("saved participant response",readonly.filter(has_text=("可以" if lang=="zh" else "Yes")),secondoff)
        folder=os.getenv("RL_FOLD_SHOTS")
        if folder:
            dest=Path(folder);dest.mkdir(parents=True,exist_ok=True)
            h.locator(".final-banner").screenshot(path=dest/f"{ENGINE}-{lang}-{width}-confirmed.png")
        with h.expect_download() as pending:h.locator(".final-banner a[download]").click()
        ics=pending.value.path().read_bytes()
        assert ("DTSTART:"+second.strftime("%Y%m%dT%H%M%SZ")+"\r\n").encode() in ics
        if width==320:
            # An organizer adds the other occurrence after a guest has voted.
            # The two times now appear in independently rendered groups.
            revised=api(host,origin,"/api/polls","POST",{"title":"One more time","timezone":zone,"duration":15,
                "slots":[iso(first),iso(second-timedelta(days=2))]},201)["poll"]
            revpath="/api/polls/"+revised["id"]
            api(guest,origin,revpath)
            old=next(s["id"] for s in revised["slots"] if datetime.fromisoformat(s["start"])==first)
            votes={s["id"]:"no" for s in revised["slots"]}
            api(guest,origin,revpath+"/ballot","PUT",{"name":"A participant","choices":votes,"responseId":None})
            api(host,origin,revpath+"/candidates","PUT",{"revision":revised["candidateRevision"],"add":[iso(second)],"remove":[],
                "expectedAccount":api(host,origin,"/api/me")["user"]["id"]})
            latest=api(guest,origin,revpath)["poll"]
            added=next(s["id"] for s in latest["slots"] if datetime.fromisoformat(s["start"])==second)
            assert g.goto(origin+"/p/"+revised["id"]+"?lang="+lang).ok
            def field(sid):
                return g.locator(".ballot-row").filter(has=g.locator('input[name="s:'+sid+'"]'))
            new=field(added)
            label("newly added time",new.locator(".vote-matrix-when small"),secondoff)
            g.locator("#candidate-answered summary").click()
            label("previously answered time",field(old).locator(".vote-matrix-when small"),firstoff)
            new.locator('input[value="yes"]').check()
            with g.expect_response(lambda r:r.url.endswith("/ballot") and r.request.method=="PUT" and r.ok):
                g.locator('form:has(.ballot-row) button[type=submit]').click()
            assert api(guest,origin,revpath)["mine"]["choices"]=={**votes,added:"yes"}
        assert h.evaluate("document.documentElement.scrollWidth<=innerWidth") and not errors
        print(f"{ENGINE} {lang} {width} {zone} {'single' if single else 'pair'}: {observed}, ICS {iso(second)}",flush=True)
        return [stage for stage,_,ok in observed if not ok]
    finally:
        host.close();guest.close()

if __name__=="__main__":
    failures=[]
    with service["application"]() as origin, sync_playwright() as pw:
        browser=getattr(pw,ENGINE).launch(**({"executable_path":BINARY} if BINARY else {}))
        profiles=((320,720),(834,1194),(1440,900))
        for l,lang in enumerate(("zh","en")):
            for i,(w,h) in enumerate(profiles):
                failures+=run(browser,origin,lang,w,h,ZONES[(i+l)%2],i==2)
        browser.close()
    assert not failures, failures
