"""Move saved anonymous responses across devices without losing votes or duplicating participants."""
from datetime import datetime,timedelta,timezone
from pathlib import Path
from secrets import token_hex
from urllib.parse import urlsplit,parse_qs
import os,runpy
from playwright.sync_api import sync_playwright,expect
service=runpy.run_path(str(Path(__file__).with_name("check-account-entry.py")))

def profile(width,height):
    return dict(viewport={"width":width,"height":height},has_touch=width<1024,
                is_mobile=width<700,locale="en-US",timezone_id="UTC",reduced_motion="reduce")

def run(browser,origin,series,source_size,target_size):
    language="zh" if source_size[0]==834 else "en"
    def localized(size):
        return {**profile(*size),"locale":"zh-CN" if language=="zh" else "en-US"}
    host=browser.new_context();source=browser.new_context(**localized(source_size));target=browser.new_context(**localized(target_size))
    other=browser.new_context(**localized(target_size))
    contexts=[host,source,target,other]
    kind="series" if series else "poll";api="/api/series" if series else "/api/polls";vote="#series-vote" if series else "#vote"
    try:
        source.grant_permissions(["clipboard-read","clipboard-write"],origin=origin)
        def send(context,path,payload,method="post"):
            result=getattr(context.request,method)(origin+path,headers={"Origin":origin},data=payload)
            assert result.ok,(result.status,path);return result.json()
        send(host,"/api/auth/register",{"name":"Studio host","email":token_hex(8)+"@example.test","password":"Harbour Chimes Seven Cedars 43"})
        start=(datetime.now(timezone.utc)+timedelta(days=15)).replace(hour=18,minute=0,second=0,microsecond=0)
        stamp=lambda n:(start+timedelta(days=n)).isoformat().replace("+00:00","Z")
        draft={"title":"Community design lab","timezone":"UTC","duration":60,"slots":[stamp(i) for i in range(5)]}
        if series:draft["sessionCount"]=2
        result=send(host,api,draft);id=result["id"] if series else result["poll"]["id"]
        endpoint=api+"/"+id;path=("/s/" if series else "/p/")+id
        invitation=origin+path+"?lang="+language
        read=lambda ctx:ctx.request.get(origin+endpoint).json()
        def open_vote(ctx):
            page=ctx.new_page();page.set_default_timeout(12000);page.goto(invitation,wait_until="networkidle");return page
        def ballot(page,name,value):
            page.locator(vote+" input[name=name]").fill(name)
            for choice in page.locator(vote+" input[value="+value+"]").all():choice.check()
        def submit(page,status=200):
            with page.expect_response(lambda r:r.url.endswith("/ballot") and r.request.method=="PUT" and r.status==status):
                page.locator(vote+" [type=submit]").click()
        a=open_vote(source);ballot(a,"Avery","yes");submit(a)
        before=read(source)["mine"];ballot_id=before["id"]
        owner=read(host)
        send(host,endpoint+"/people/"+ballot_id,{"required":True},"put")
        send(host,endpoint+"/candidates",{"revision":owner[kind]["candidateRevision"],"add":[stamp(5)],"remove":[]},"put")
        a.goto(invitation,wait_until="networkidle")
        expect(a.locator(vote+" progress")).to_have_attribute("value","5")
        source_delete=open_vote(source)
        source_issue=open_vote(source) if source_size[0]==390 else None
        stale_target=open_vote(target);ballot(stale_target,"Unsent target","no")
        # A separate already-saved response must not be overwritten.
        occupied=open_vote(other);ballot(occupied,"Morgan","maybe");submit(occupied)
        other_before=read(other)["mine"]
        # The source must explicitly create a private transfer link.
        source_writes=[];a.on("request",lambda r:source_writes.append(r.url) if r.method=="POST" and r.url.endswith("/response-transfer") else None)
        a.locator("[data-response-transfer]").click()
        d=a.locator("dialog.response-transfer-dialog")
        expect(d).to_be_visible();assert not source_writes
        assert d.evaluate("d=>d.scrollWidth<=d.clientWidth+1 && d.getBoundingClientRect().left>=0 && d.getBoundingClientRect().right<=innerWidth+1")
        def issue_copy():
            with a.expect_response(lambda r:r.url.endswith("/response-transfer") and r.ok):
                d.locator("#transfer-generate").click()
            expect(d.locator("#transfer-copy")).to_be_visible()
            d.locator("#transfer-copy").click()
            try:link=a.evaluate("navigator.clipboard.readText()")
            except Exception:
                expect(d.locator("#transfer-manual")).to_be_visible();link=d.locator("#transfer-manual").input_value()
            f=parse_qs(urlsplit(link).fragment);assert f["ballot"][0]==ballot_id and f["response"][0].startswith("rl1_")
            assert len(f["response"][0])==68 and f["response"][0] not in urlsplit(link).query
            return link
        original_link=issue_copy()
        link=issue_copy() if source_size[0]==390 else original_link
        if os.getenv("TRANSFER_SCREENSHOTS"):
            a.screenshot(path=str(Path(os.environ["TRANSFER_SCREENSHOTS"])/(f"{kind}-{source_size[0]}-source.png")),animations="disabled")
        d.locator("#transfer-close").click();expect(d).to_have_count(0)
        # An abandoned source draft is intentionally not transferred.
        a.locator(vote+" .vote-matrix-row:visible input[value=no]").first.check()
        expect(a.locator(vote+" progress")).to_have_attribute("value","6")
        recv=target.new_page();recv.set_default_timeout(12000)
        claim_requests=[];request_urls=[]
        recv.on("request",lambda r:(request_urls.append(r.url),claim_requests.append(r.url) if r.method=="POST" and r.url.endswith("/response-claim") else None))
        code=parse_qs(urlsplit(link).fragment)["response"][0]
        def open_link(page,url):
            page.goto(url,wait_until="networkidle")
            expect(page.locator("dialog.response-transfer-dialog")).to_be_visible()
            assert not urlsplit(page.url).fragment and code not in page.url
            assert code not in page.evaluate("JSON.stringify([localStorage,sessionStorage,history.state])")
        if link!=original_link:
            open_link(recv,original_link)
            with recv.expect_response(lambda r:r.url.endswith("/response-claim") and r.status==409):
                recv.locator("#transfer-claim").click()
            expect(recv.locator("[data-transfer-status]")).to_be_visible()
            assert read(source)["mine"]["id"]==ballot_id and read(target)["mine"] is None
            recv.locator("#transfer-cancel").click()
        if source_size[0]==390:
            # Changing only the non-secret response ID must not cause a claim.
            wrong="0"*32 if ballot_id!="0"*32 else "1"*32
            open_link(recv,link.replace("ballot="+ballot_id,"ballot="+wrong))
            with recv.expect_response(lambda r:r.url.endswith("/response-claim") and r.status==409):
                recv.locator("#transfer-claim").click()
            assert read(source)["mine"]["id"]==ballot_id and read(target)["mine"] is None
            recv.locator("#transfer-cancel").click()
            open_link(recv,link.replace("ballot="+ballot_id,"ballot=invalid"))
            assert not recv.locator("#transfer-claim").count()
            recv.locator("#transfer-cancel").click()
        # An existing recipient never silently loses their own ballot.
        occupied.goto(link,wait_until="networkidle")
        expect(occupied.locator("dialog.response-transfer-dialog")).to_be_visible()
        assert not occupied.locator("#transfer-claim").count()
        assert read(other)["mine"]==other_before
        occupied.locator("#transfer-cancel").click()
        attempts=len(claim_requests)
        open_link(recv,link)
        assert len(claim_requests)==attempts and read(target)["mine"] is None
        if os.getenv("TRANSFER_SCREENSHOTS"):
            recv.screenshot(path=str(Path(os.environ["TRANSFER_SCREENSHOTS"])/(f"{kind}-{target_size[0]}-claim.png")),animations="disabled")
        recv.locator("#transfer-cancel").click()
        assert read(source)["mine"]["id"]==ballot_id and read(target)["mine"] is None
        open_link(recv,link)
        if source_size[0]==390:
            def lose_ack(route):
                response=route.fetch();assert response.ok
                route.abort()
            recv.route("**/response-claim",lose_ack,times=1)
            recv.locator("#transfer-claim").click()
        else:
            with recv.expect_response(lambda r:r.url.endswith("/response-claim") and r.ok):recv.locator("#transfer-claim").click()
        expect(recv.locator("dialog.response-transfer-dialog")).to_have_count(0)
        expect(recv.locator(vote+" progress")).to_have_attribute("value","5")
        assert recv.locator(vote+" .vote-matrix-row:visible").count()==1
        assert read(target)["mine"]==before and read(source)["mine"] is None
        assert all(code not in url for url in request_urls)
        assert all(code not in recv.evaluate("JSON.stringify("+expr+")") for expr in ["localStorage","sessionStorage","history.state"])
        # Host raises another candidate while both stale browser pages remain open.
        current=read(host);send(host,endpoint+"/candidates",{"revision":current[kind]["candidateRevision"],"add":[stamp(6)],"remove":[]},"put")
        submit(a,409);expect(a.locator("#response-changed-notice")).to_be_visible()
        assert read(source)["mine"] is None
        expect(a.locator(vote+" input[name=name]")).to_have_value("")
        submit(stale_target,409);expect(stale_target.locator("#response-changed-notice")).to_be_visible()
        expect(stale_target.locator(vote+" input[name=name]")).to_have_value("Avery")
        # A stale source cannot withdraw a response after it has moved.
        source_delete.locator("#withdraw").click()
        with source_delete.expect_response(lambda r:r.url.endswith("/ballot") and r.request.method=="DELETE" and r.status==409):
            source_delete.locator("dialog:modal button[value=ok]").click()
        expect(source_delete.locator("#response-changed-notice")).to_be_visible()
        if source_issue:
            source_issue.locator("[data-response-transfer]").click()
            with source_issue.expect_response(lambda r:r.url.endswith("/response-transfer") and r.status==409):
                source_issue.locator("#transfer-generate").click()
            expect(source_issue.locator("dialog.response-transfer-dialog")).to_have_count(0)
            expect(source_issue.locator("#response-changed-notice")).to_be_visible()
        # The receiving device can answer just the future additions.
        recv.goto(invitation,wait_until="networkidle")
        expect(recv.locator(vote+" progress")).to_have_attribute("value","5")
        assert recv.locator(vote+" .vote-matrix-row:visible").count()==2
        for radio in recv.locator(vote+" .vote-matrix-row:visible input[value=yes]").all():radio.check()
        submit(recv)
        final=read(host);assert final[kind]["responseCount"]==2
        assert next(x for x in final["people"] if x["id"]==ballot_id)["required"] is True
        assert read(target)["mine"]["id"]==ballot_id and len(read(target)["mine"]["choices"])==7
        print(kind,source_size,"→",target_size,": explicit claim; link cleanup/privacy; occupied rejection; old source/target guarded; same ballot and required status retained.",flush=True)
    finally:
        for ctx in contexts:ctx.close()

def same_invitation(browser,origin,series,size):
    language="zh" if size[0]==834 else "en"
    host=browser.new_context();source=browser.new_context();target=browser.new_context(**profile(*size));other=browser.new_context()
    api="/api/series" if series else "/api/polls";kind="series" if series else "poll";vote="#series-vote" if series else "#vote"
    try:
        def send(ctx,path,payload,method="post"):
            res=getattr(ctx.request,method)(origin+path,headers={"Origin":origin},data=payload)
            assert res.ok,(path,res.status);return res.json()
        def register(ctx,name):
            send(ctx,"/api/auth/register",{"name":name,"email":token_hex(8)+"@example.test","password":"Harbour Chimes Seven Cedars 43"})
        register(host,"Organizer")
        start=(datetime.now(timezone.utc)+timedelta(days=25)).replace(hour=9,minute=0,second=0,microsecond=0)
        invitation=dict(title="Volunteer garden meeting",timezone="UTC",duration=30,slots=[(start+timedelta(days=i)).isoformat() for i in range(4)])
        if series:invitation["sessionCount"]=2
        result=send(host,api,invitation);id=result["id"] if series else result["poll"]["id"]
        base=api+"/"+id;url=origin+("/s/" if series else "/p/")+id+("?lang=en" if language=="en" else "")
        read=lambda ctx:ctx.request.get(origin+base).json()
        source.request.get(origin+base)
        slots=read(host)[kind]["slots"]
        send(source,base+"/ballot",{"name":"Jamie","choices":{s["id"]:"yes" for s in slots},"responseId":None,"candidateRevision":read(host)[kind]["candidateRevision"]},"put")
        saved=read(source)["mine"]
        issued=send(source,base+"/response-transfer",{"responseId":saved["id"]})
        link=url+"#response="+issued["code"]+"&ballot="+saved["id"]
        page=target.new_page();page.set_default_timeout(12000)
        # Exercise the native hashchange fallback on a fragment navigation
        # when no popstate notification reaches the app.
        if size[0]==834:
            page.add_init_script("""window.addEventListener('popstate',e=>{
                if(e.isTrusted && location.hash.includes('response=')) e.stopImmediatePropagation();
            },true)""")
        page.goto(url,wait_until="networkidle")
        f=page.locator(vote);name=f.locator("input[name=name]");progress=f.locator("progress")
        private="Unsent local response "+token_hex(4)
        name.fill(private);f.locator("input[value=maybe]").first.check()
        expect(progress).to_have_attribute("value","1")
        entry=page.evaluate("history.state.rlEntry")
        claims=[];page.on("request",lambda r:claims.append(r.url) if r.method=="POST" and r.url.endswith("/response-claim") else None)
        def open_same():
            # Navigate to the actual transfer fragment on the current document,
            # as opening a copied URL with the same path and query would do.
            page.goto(link)
            page.wait_for_function("!location.hash")
            assert not urlsplit(page.url).fragment
        def modal():
            d=page.locator("dialog.response-transfer-dialog")
            expect(d).to_be_visible();return d
        def preserved():
            expect(name).to_have_value(private)
            expect(progress).to_have_attribute("value","1")
            assert f.locator("input[value=maybe]:checked").count()==1
        # Account verification may fail temporarily. Neither the transfer nor
        # the unfinished choices should be lost or exposed on the error page.
        page.route("**/api/me",lambda route:route.abort(),times=1)
        open_same()
        expect(page.locator("#again")).to_be_visible()
        assert not f.count() and private not in page.locator("#main").inner_text()
        page.locator("#again").click()
        d=modal()
        expect(d.locator("[data-transfer-draft-warning]")).to_be_visible()
        assert page.evaluate("history.state.rlEntry")!=entry
        assert not claims
        if os.getenv("TRANSFER_SCREENSHOTS"):
            page.screenshot(path=str(Path(os.environ["TRANSFER_SCREENSHOTS"])/(f"{kind}-{size[0]}-same-invitation.png")),animations="disabled")
        d.locator("#transfer-cancel").click();expect(d).to_have_count(0);preserved()
        assert read(target)["mine"] is None and read(source)["mine"]==saved
        assert private not in page.evaluate("JSON.stringify([localStorage,sessionStorage,history.state])")
        assert issued["code"] not in page.evaluate("JSON.stringify([localStorage,sessionStorage,history.state])")
        page.go_back();preserved();assert not d.count()
        page.go_forward();preserved();assert not d.count()
        # Leaving a failed verification clears the capability from memory, but
        # coming back to the unfinished response still restores its draft.
        page.route("**/api/me",lambda route:route.abort(),times=1)
        open_same();expect(page.locator("#again")).to_be_visible()
        page.locator('#main a[href="/"]').click()
        expect(page.locator(".suite-hero")).to_be_visible()
        page.go_back();preserved();assert not d.count()
        # A route change to another invitation must never inherit the draft.
        other_event=send(host,api,{**invitation,"title":"Separate volunteer planning"})
        other_id=other_event["id"] if series else other_event["poll"]["id"]
        other_base=api+"/"+other_id
        source.request.get(origin+other_base)
        other_state=source.request.get(origin+other_base).json()[kind]
        send(source,other_base+"/ballot",{"name":"Taylor","choices":{s["id"]:"yes" for s in other_state["slots"]},"responseId":None,"candidateRevision":other_state["candidateRevision"]},"put")
        other_saved=source.request.get(origin+other_base).json()["mine"]
        other_issue=send(source,other_base+"/response-transfer",{"responseId":other_saved["id"]})
        different=("/s/" if series else "/p/")+other_id+("?lang=en" if language=="en" else "")+"#response="+other_issue["code"]+"&ballot="+other_saved["id"]
        page.evaluate("async path=>(await import('/ui.js')).go(path)",different)
        d=modal();assert private not in page.locator("#main").inner_text()
        assert not d.locator("[data-transfer-draft-warning]").count()
        d.locator("#transfer-cancel").click();expect(d).to_have_count(0)
        page.go_back();preserved();assert not d.count()
        # An invite read can also fail after identity verification succeeds.
        # In-page retry must still restore the unfinished choices and link.
        page.route("**"+base,lambda route:route.abort(),times=1)
        open_same()
        expect(page.locator("#again")).to_be_visible();assert not f.count()
        page.locator("#again").click();d=modal()
        expect(d.locator("[data-transfer-draft-warning]")).to_be_visible()
        d.locator("#transfer-cancel").click();expect(d).to_have_count(0);preserved()
        open_same();d=modal();expect(d.locator("[data-transfer-draft-warning]")).to_be_visible()
        assert not claims
        assert d.evaluate("d=>d.scrollWidth<=d.clientWidth+1 && d.getBoundingClientRect().right<=innerWidth+1")
        with page.expect_response(lambda r:r.url.endswith("/response-claim") and r.ok):
            d.locator("#transfer-claim").click()
        expect(d).to_have_count(0);expect(name).to_have_value("Jamie");expect(progress).to_have_attribute("value","4")
        assert read(target)["mine"]==saved and read(source)["mine"] is None
        page.go_back();expect(name).to_have_value("Jamie");expect(progress).to_have_attribute("value","4")
        assert not d.count()
        # A second transfer must not make an old local unsubmitted form resurface.
        other.request.get(origin+base)
        moved=send(target,base+"/response-transfer",{"responseId":saved["id"]})
        send(other,base+"/response-claim",{"code":moved["code"],"responseId":saved["id"]})
        page.go_back();expect(progress).to_have_attribute("value","0")
        assert name.input_value()!=private and not d.count()
        # A new, changed account must not see the previously anonymous draft.
        name.fill(private);f.locator("input[value=maybe]").first.check()
        third=send(other,base+"/response-transfer",{"responseId":saved["id"]})
        link=url+"#response="+third["code"]+"&ballot="+saved["id"]
        register(target,"Another account")
        open_same();d=modal()
        assert private not in page.locator("#main").inner_text() and name.input_value()!=private
        assert not d.locator("[data-transfer-draft-warning]").count()
        d.locator("#transfer-cancel").click();expect(d).to_have_count(0)
        expect(progress).to_have_attribute("value","0")
        assert read(other)["mine"]==saved and read(target)["mine"] is None
        print(kind,size,language,": same-page transfer retains draft on cancel, both read retries, explicit replacement, Back/Forward never replay transfer or prior draft, separate invitations and changed accounts stay isolated.",flush=True)
    finally:
        for ctx in [host,source,target,other]:ctx.close()

def organizer_same_invitation(browser,origin,series,size):
    host=browser.new_context(**profile(*size));source=browser.new_context()
    api="/api/series" if series else "/api/polls";kind="series" if series else "poll";vote="#series-vote" if series else "#vote"
    try:
        def send(ctx,path,payload,method="post"):
            res=getattr(ctx.request,method)(origin+path,headers={"Origin":origin},data=payload)
            assert res.ok,(path,res.status);return res.json()
        send(host,"/api/auth/register",{"name":"Host","email":token_hex(8)+"@example.test","password":"Harbour Chimes Seven Cedars 43"})
        start=(datetime.now(timezone.utc)+timedelta(days=25)).replace(hour=9,minute=0,second=0,microsecond=0)
        invitation=dict(title="Host's volunteer group",timezone="UTC",duration=30,slots=[(start+timedelta(days=i)).isoformat() for i in range(4)])
        if series:invitation["sessionCount"]=2
        result=send(host,api,invitation);id=result["id"] if series else result["poll"]["id"]
        base=api+"/"+id;url=origin+("/s/" if series else "/p/")+id+"?lang=en"
        read=lambda ctx:ctx.request.get(origin+base).json()
        source.request.get(origin+base)
        event=read(host)[kind]
        send(source,base+"/ballot",{"name":"Jamie","choices":{s["id"]:"yes" for s in event["slots"]},"responseId":None,"candidateRevision":event["candidateRevision"]},"put")
        saved=read(source)["mine"];issued=send(source,base+"/response-transfer",{"responseId":saved["id"]})
        link=url+"#response="+issued["code"]+"&ballot="+saved["id"]
        page=host.new_page();page.goto(url,wait_until="networkidle")
        page.locator("[data-mode=vote]" if series else "[data-tab=vote]").click()
        f=page.locator(vote);name=f.locator("input[name=name]");progress=f.locator("progress")
        name.fill("Organizer unfinished response");f.locator("input[value=maybe]").first.check()
        expect(progress).to_have_attribute("value","1")
        page.goto(link);d=page.locator("dialog.response-transfer-dialog");expect(d).to_be_visible()
        expect(d.locator("[data-transfer-draft-warning]")).to_be_visible()
        d.locator("#transfer-cancel").click();expect(d).to_have_count(0)
        expect(name).to_have_value("Organizer unfinished response");expect(progress).to_have_attribute("value","1")
        page.goto(link);expect(d).to_be_visible()
        with page.expect_response(lambda r:r.url.endswith("/response-claim") and r.ok):
            d.locator("#transfer-claim").click()
        expect(d).to_have_count(0);expect(name).to_have_value("Jamie");expect(progress).to_have_attribute("value","4")
        assert read(host)["mine"]==saved and read(source)["mine"] is None
        page.go_back();expect(page.locator("[data-mode=vote]" if series else "[data-tab=vote]")).to_be_visible()
        page.locator("[data-mode=vote]" if series else "[data-tab=vote]").click()
        expect(name).to_have_value("Jamie");expect(progress).to_have_attribute("value","4")
        print(kind,size,": organizer's own unfinished response remains on cancel; explicit transfer replaces it and preserves saved participant identity.",flush=True)
    finally:host.close();source.close()

def locked(browser,origin,series):
    host=browser.new_context();a=browser.new_context(**profile(320,800));b=browser.new_context(**profile(390,844))
    a.grant_permissions(["clipboard-read","clipboard-write"],origin=origin)
    api="/api/series" if series else "/api/polls";kind="series" if series else "poll";vote="#series-vote" if series else "#vote"
    try:
        def send(ctx,path,payload,method="post"):
            res=getattr(ctx.request,method)(origin+path,headers={"Origin":origin},data=payload);assert res.ok,(path,res.status);return res.json()
        send(host,"/api/auth/register",{"name":"Studio host","email":token_hex(8)+"@example.test","password":"Harbour Chimes Seven Cedars 43"})
        start=(datetime.now(timezone.utc)+timedelta(days=30)).replace(hour=9,minute=0,second=0,microsecond=0)
        draft=dict(title="Confirmed reading sessions",timezone="UTC",duration=30,slots=[(start+timedelta(days=i)).isoformat() for i in range(4)])
        if series:draft["sessionCount"]=2
        output=send(host,api,draft);id=output["id"] if series else output["poll"]["id"]
        path=("/s/" if series else "/p/")+id;url=origin+path+"?lang=en";base=api+"/"+id
        read=lambda ctx:ctx.request.get(origin+base).json()
        page=a.new_page();page.goto(url)
        page.locator(vote+" input[name=name]").fill("River")
        for option in page.locator(vote+" input[value=yes]").all():option.check()
        with page.expect_response(lambda r:r.url.endswith("/ballot") and r.ok):page.locator(vote+" [type=submit]").click()
        mine=read(a)["mine"];event=read(host)[kind];ids=[x["id"] for x in event["slots"]]
        send(host,base+"/finalize",{"candidateRevision":event["candidateRevision"],**({"slotIds":ids[:2],"revision":event["revision"]} if series else {"slotId":ids[0]})})
        page.goto(url,wait_until="networkidle");assert not page.locator(vote).count()
        opener=page.locator("[data-response-transfer]")
        opener.click();d=page.locator(".response-transfer-dialog")
        expect(d.locator("#transfer-close")).to_be_focused()
        for _ in range(3):
            page.keyboard.press("Tab")
            assert d.evaluate("d=>d.contains(document.activeElement)")
        page.keyboard.press("Escape")
        expect(d).to_have_count(0);expect(opener).to_be_focused()
        opener.click()
        def fits(page,dialog,button):
            assert dialog.evaluate("d=>d.scrollWidth<=d.clientWidth+1 && d.getBoundingClientRect().left>=0 && d.getBoundingClientRect().right<=innerWidth+1")
            action=dialog.locator(button);action.scroll_into_view_if_needed()
            assert action.evaluate("b=>{const r=b.getBoundingClientRect();return r.left>=0&&r.top>=0&&r.right<=innerWidth+1&&r.bottom<=innerHeight+1}")
        fits(page,d,"#transfer-generate")
        page.set_viewport_size({"width":844,"height":390})
        fits(page,d,"#transfer-generate")
        d.locator("#transfer-generate").click();expect(d.locator("#transfer-copy")).to_be_visible()
        fits(page,d,"#transfer-copy")
        d.locator("#transfer-copy").click()
        link=page.evaluate("navigator.clipboard.readText()")
        dest=b.new_page();dest.goto(link,wait_until="networkidle")
        modal=dest.locator(".response-transfer-dialog")
        expect(modal).to_contain_text("currently closed")
        expect(modal.locator("#transfer-cancel")).to_be_focused()
        dest.keyboard.press("Escape")
        expect(modal).to_have_count(0);expect(dest.locator("#main h1")).to_be_focused()
        assert read(b)["mine"] is None
        dest.goto(link,wait_until="networkidle")
        expect(modal).to_be_visible()
        dest.set_viewport_size({"width":844,"height":390})
        fits(dest,modal,"#transfer-claim")
        assert read(b)["mine"] is None
        with dest.expect_response(lambda r:r.url.endswith("/response-claim") and r.ok):dest.locator("#transfer-claim").click()
        expect(dest.locator(".response-transfer-dialog")).to_have_count(0);assert not dest.locator(vote).count()
        assert read(b)["mine"]==mine and read(a)["mine"] is None
        result=read(host)[kind];assert result["status"]=="final" and result["responseCount"]==1
        print(kind+": 320px portrait and 844x390 landscape modal controls visible; Tab/Escape focus; confirmed event transfers view access only and final schedule unchanged.",flush=True)
    finally:
        for context in [host,a,b]:context.close()

if __name__=="__main__":
    with sync_playwright() as p:
        browser=p.chromium.launch(executable_path=service["CHROME"])
        with service["application"]() as origin:
            for pair in [((390,844),(1440,900)),((834,1194),(390,844)),((1440,900),(834,1194))]:
                for series in (False,True):run(browser,origin,series,*pair)
            for series in (False,True):locked(browser,origin,series)
        # Each device pair uses an independent test database and the normal
        # account creation rate limit; no security controls are disabled.
        for size in [(390,844),(834,1194),(1440,900)]:
            with service["application"]() as origin:
                for series in (False,True):
                    same_invitation(browser,origin,series,size)
                    organizer_same_invitation(browser,origin,series,size)
        browser.close()
