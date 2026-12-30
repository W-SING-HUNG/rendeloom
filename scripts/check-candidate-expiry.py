"""A candidate starting while a response is being edited must become read-only."""
from datetime import datetime, timedelta, timezone
from pathlib import Path
from secrets import token_hex
import time
import runpy
from playwright.sync_api import sync_playwright, expect
service=runpy.run_path(str(Path(__file__).with_name("check-account-entry.py")))
def iso(value):
    return value.isoformat().replace("+00:00","Z")
def setup(browser,origin,series,at):
    contexts=[browser.new_context(viewport={"width":390,"height":844},has_touch=True,is_mobile=True,
                                  timezone_id="UTC",locale="en-US",reduced_motion="reduce") for _ in range(4)]
    host,a,b,c=contexts
    kind="series" if series else "poll";base="/api/series" if series else "/api/polls"
    vote="#series-vote" if series else "#vote";prefix="choice-" if series else "s:"
    def request(ctx,path,payload,method="post"):
        response=getattr(ctx.request,method)(origin+path,headers={"Origin":origin},data=payload)
        assert response.ok,(response.status,response.text())
        return response.json()
    request(host,"/api/auth/register",{"name":"Studio","email":token_hex(8)+"@example.test","password":"Harbour Chimes Seven Cedars 43"})
    starts=[iso(at+timedelta(days=i)) for i in range(1,5)]
    data=dict(title="Garden reading circle",duration=30,timezone="UTC",slots=starts)
    if series:data["sessionCount"]=2
    created=request(host,base,data)
    sid=created["id"] if series else created["poll"]["id"]
    endpoint=base+"/"+sid;address=origin+("/s/" if series else "/p/")+sid+"?lang=en"
    read=lambda ctx:ctx.request.get(origin+endpoint).json()
    old=read(a)[kind]; oldids=[s["id"] for s in old["slots"]]
    request(a,endpoint+"/ballot",{"name":"Avery","choices":dict.fromkeys(oldids,"yes"),"candidateRevision":old["candidateRevision"],"responseId":None},"put")
    request(host,endpoint+"/candidates",{"revision":old["candidateRevision"],"add":[iso(at)],"remove":[]},"put")
    current=read(b)[kind];near=next(s["id"] for s in current["slots"] if s["id"] not in oldids)
    request(b,endpoint+"/ballot",{"name":"Morgan","choices":dict.fromkeys(oldids+[near],"yes"),"candidateRevision":current["candidateRevision"],"responseId":None},"put")
    ap=a.new_page();bp=b.new_page()
    for page in (ap,bp): page.set_default_timeout(10000);page.goto(address,wait_until="networkidle")
    def choose(page,id,value):
        page.locator(vote+' input[name="'+prefix+id+'"][value="'+value+'"]').check()
    # Avery has answered the four old times but not the new, near-start time.
    expect(ap.locator(".candidate-response-notice")).to_be_visible()
    choose(ap,near,"maybe")
    ap.locator("#candidate-answered > summary").click()
    choose(ap,oldids[0],"no")
    # Morgan answered the new time before its start, then made an unsent change.
    choose(bp,near,"no"); choose(bp,oldids[0],"maybe")
    assert datetime.now(timezone.utc)<at,(series,"test setup exceeded the boundary")
    return locals()

def verify(s):
    a,b,c,host,ap,bp,near,oldids,read,kind,endpoint,address,vote,prefix=(
        s[k] for k in ("a","b","c","host","ap","bp","near","oldids","read","kind","endpoint","address","vote","prefix"))
    latest=read(host)[kind]
    assert set(latest["respondableSlotIds"])==set(oldids)
    assert latest["candidateRevision"]==s["current"]["candidateRevision"]
    assert latest["pendingResponseCount"]==0
    for page,ctx,expected,past_answer in [(ap,a,"no",None),(bp,b,"maybe","yes")]:
        with page.expect_response(lambda r:r.url.endswith("/ballot") and r.status==409):
            page.locator(vote+" [type=submit]").click()
        expect(page.locator(vote+" progress")).to_have_attribute("max","4")
        expect(page.locator(vote+" progress")).to_have_attribute("value","4")
        assert page.locator(vote+' input[name="'+prefix+near+'"]').count()==0
        expect(page.locator(vote+' input[name="'+prefix+oldids[0]+'"][value="'+expected+'"]')).to_be_checked()
        summary=page.locator("#candidate-past > summary");summary.click()
        expect(page.locator("#candidate-past li")).to_have_count(1)
        expect(page.locator("#candidate-past li b")).to_have_text("Yes" if past_answer=="yes" else "No response")
        assert page.locator("#candidate-past input").count()==0
        with page.expect_response(lambda r:r.url.endswith("/ballot") and r.ok):
            page.locator(vote+" [type=submit]").click()
        saved=read(ctx)["mine"]["choices"]
        assert saved.get(near)==past_answer and saved[oldids[0]]==expected
    # A brand-new visitor has four real choices; the past time is not required.
    cp=c.new_page();cp.goto(address,wait_until="networkidle")
    cp.locator(vote+" input[name=name]").fill("River")
    expect(cp.locator(vote+" progress")).to_have_attribute("max","4")
    assert cp.locator(vote+' input[name="'+prefix+near+'"]').count()==0
    for radio in cp.locator(vote+" input[value=yes]").all():radio.check()
    with cp.expect_response(lambda r:r.url.endswith("/ballot") and r.ok):
        cp.locator(vote+" [type=submit]").click()
    assert set(read(c)["mine"]["choices"])==set(oldids)
    assert read(host)[kind]["completeResponseCount"]==3
    print(kind+": expired unanswered option excluded; stale-page 409 same revision preserved future draft; original past response untouched; new visitor answered only future times.",flush=True)
    for context in s["contexts"]:context.close()

if __name__=="__main__":
    with service["application"]() as origin,sync_playwright() as p:
        browser=p.chromium.launch(executable_path=service["CHROME"])
        # Prepare both product types at the same real start boundary.
        at=(datetime.now(timezone.utc)+timedelta(seconds=35)).replace(microsecond=0)
        states=[setup(browser,origin,series,at) for series in (False,True)]
        time.sleep(max(0,(at-datetime.now(timezone.utc)).total_seconds())+.4)
        for state in states:verify(state)
        browser.close()
