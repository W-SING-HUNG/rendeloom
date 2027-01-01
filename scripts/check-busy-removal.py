"""Exercise busy-block removal, reconciliation and keyboard continuation on a real local service."""
from datetime import datetime,timedelta,timezone
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
import os,runpy,shutil

ROOT=Path(__file__).resolve().parents[1]
CHROME=os.getenv("CHROME_BIN") or shutil.which("chromium") or shutil.which("google-chrome")
assert CHROME,"Set CHROME_BIN to an installed Chromium or Chrome."
helpers=runpy.run_path(str(ROOT/"scripts/check-invitation-account-scope.py"))
app=helpers["service"]["application"]
send,register,sign_in=helpers["send"],helpers["register"],helpers["sign_in"]
HIT="""e=>{const r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2,k=document.elementFromPoint(x,y);return x>=0&&x<innerWidth&&y>=0&&y<innerHeight&&(k===e||e.contains(k))}"""

def run(browser,origin,w,h,lang):
    zh=lang=="zh"
    ctx=browser.new_context(viewport={"width":w,"height":h},has_touch=w<1000,is_mobile=w<700,
        locale="zh-CN" if zh else "en-US",timezone_id="UTC",reduced_motion="reduce")
    try:
        credentials,owner=register(ctx,origin,"Calendar owner")
        date=(datetime.now(timezone.utc)+timedelta(days=7)).date().isoformat()
        ids=[]
        for i in range(7):
            ids.append(send(ctx,origin,"/api/busy-blocks",{
                "title":"Private commitment "+str(i+1),"timezone":"UTC",
                "start":date+f"T{8+i*2:02d}:00:00Z","end":date+f"T{9+i*2:02d}:00:00Z",
                "repeatWeeks":1,"repeatCount":1})["block"]["id"])
        page=ctx.new_page();errors=[]
        page.on("pageerror",lambda e:errors.append(str(e)))
        page.goto(origin+"/busy?lang="+lang)
        expect(page.locator("[data-busy-id]")).to_have_count(7)
        def card(i):return page.locator('[data-busy-id="'+i+'"]')
        def remove(i):return card(i).locator("[data-delete-busy]")
        def check(i):return card(i).locator("[data-check-busy]")
        def feedback(i):return card(i).locator(".form-error")
        def records():return {b["id"]:b for b in send(ctx,origin,"/api/busy-blocks",method="GET")["blocks"]}
        def focus(control):
            expect(control).to_be_focused()
            assert control.evaluate(HIT),(w,lang,"focused control must be visible")
            assert control.evaluate("e=>e.matches(':focus-visible')"),(w,lang,"keyboard continuation must keep a visible focus indicator")
            assert page.evaluate("document.documentElement.scrollWidth<=innerWidth+1")
        def shot(label):
            folder=os.getenv("BUSY_SCREENSHOTS")
            if folder:
                path=Path(folder);path.mkdir(parents=True,exist_ok=True)
                page.screenshot(path=str(path/f"{w}-{lang}-{label}.png"))
        def begin(i):
            button=remove(i);button.focus();page.keyboard.press("Enter")
            dlg=page.locator("dialog[open]");expect(dlg).to_be_visible()
            expect(dlg.locator('button[value=cancel]')).to_be_focused()
            return dlg
        def confirm(i):
            dlg=begin(i);page.keyboard.press("Tab")
            expect(dlg.locator('button[value=ok]')).to_be_focused()
            page.keyboard.press("Enter")
        def pattern(i):return "**/api/busy-blocks/"+i
        def hold(label):
            held=[]
            page.route(label,lambda route:held.append(route),times=1)
            return held
        def route_ready(held):
            for _ in range(100):
                if held:break
                page.wait_for_timeout(20)
            assert len(held)==1,(w,lang,"expected a single pending request")
            return held[0]
        def falseread(route):
            assert route.request.method=="GET";route.abort("failed")
        def unknown(i):
            expect(check(i)).to_be_visible()
            expect(check(i)).not_to_have_attribute("aria-disabled","true")
            expect(card(i).locator(".pill")).to_have_text("状态未知" if zh else "Status unknown")
            assert not card(i).locator("[data-edit-busy],[data-delete-busy]").count()
            expect(feedback(i)).to_contain_text("核对" if zh else "Check its current status")
            assert check(i).get_attribute("aria-describedby")==feedback(i).get_attribute("id")
            focus(check(i))
            expect(page.locator(".panel-heading .pill").first).to_contain_text("状态未知" if zh else "unknown status")
            assert page.locator("#toast").inner_text()=="" and not page.locator("#toast.show").count(),(w,lang,"a preceding success notice must not appear over an unknown result")
        # Escape never removes a record or loses keyboard position.
        dlg=begin(ids[0]);page.keyboard.press("Escape")
        expect(dlg).to_have_count(0);focus(remove(ids[0]));assert len(records())==7
        # The first write is interrupted before reaching the server and the
        # scope-checked read confirms the original row still exists.
        held=hold(pattern(ids[0]));confirm(ids[0]);request=route_ready(held)
        expect(remove(ids[0])).to_have_attribute("aria-disabled","true")
        expect(remove(ids[0])).to_be_focused()
        expect(page.locator("#busy-action-status")).to_have_text("正在移除…" if zh else "Removing…")
        assert page.locator("[data-busy-filter]:enabled,#new-busy:enabled,[data-edit-busy]:enabled").count()==0
        # A repeated key while the destructive operation is already pending
        # must not dispatch a second request or open a second confirmation.
        page.keyboard.press("Enter");assert not page.locator("dialog[open]").count()
        request.abort("failed")
        expect(feedback(ids[0])).to_have_text("忙时段尚未移除，请重试。" if zh else "The busy block was not removed. Try again.")
        focus(remove(ids[0]));assert len(records())==7
        shot("01-known-failure")
        # A malformed nominal success cannot contradict the actual row.
        held=hold(pattern(ids[0]));confirm(ids[0]);request=route_ready(held)
        request.fulfill(status=200,headers={"Content-Type":"application/json","X-RL-Account":owner},json={})
        expect(feedback(ids[0])).to_contain_text("尚未移除" if zh else "not removed")
        expect(remove(ids[0])).not_to_have_attribute("aria-disabled","true")
        focus(remove(ids[0]));assert ids[0] in records()
        # A confirmed successful write must not depend on another list GET.
        # The untouched failure route would break any redundant refresh.
        reads=[]
        def no_refresh(route):
            reads.append(route.request.url);falseread(route)
        page.route("**/api/busy-blocks",no_refresh)
        with page.expect_response(lambda r:r.url.endswith("/api/busy-blocks/"+ids[0]) and r.request.method=="DELETE" and r.ok):
            confirm(ids[0])
        expect(card(ids[0])).to_have_count(0)
        focus(card(ids[1]).locator("[data-edit-busy]"))
        assert ids[0] not in records() and reads==[]
        page.unroute("**/api/busy-blocks",no_refresh)
        shot("02-confirmed-success")
        # The server commits but the client loses the response. Only a real
        # read determines the result; do not repeat the write.
        held=hold(pattern(ids[1]));confirm(ids[1]);request=route_ready(held)
        actual=request.fetch();assert actual.ok and actual.json()=={"ok":True}
        request.abort("failed")
        expect(card(ids[1])).to_have_count(0)
        focus(card(ids[2]).locator("[data-edit-busy]"))
        assert ids[1] not in records()
        # Both the initial write and subsequent check fail: the screen cannot
        # assert either Active or Removed; keep a persistent check-only action.
        page.route("**/api/busy-blocks",falseread,times=1)
        held=hold(pattern(ids[2]));confirm(ids[2]);route_ready(held).abort("failed")
        unknown(ids[2]);assert ids[2] in records()
        shot("03-unknown")
        page.route("**/api/busy-blocks",falseread,times=1)
        check(ids[2]).press("Enter");unknown(ids[2])
        page.route("**/api/busy-blocks",lambda route:route.fulfill(status=200,
            headers={"Content-Type":"application/json","X-RL-Account":owner},json={"blocks":[{}]}),times=1)
        check(ids[2]).press("Enter");unknown(ids[2])
        with page.expect_response(lambda r:r.url.endswith("/api/busy-blocks") and r.request.method=="GET" and r.ok):
            check(ids[2]).press("Enter")
        expect(remove(ids[2])).to_be_visible();focus(remove(ids[2]))
        assert ids[2] in records()
        expect(feedback(ids[2])).to_contain_text("仍在列表中" if zh else "still listed")
        # Stale version must be reconciled, never silently delete a changed rule.
        old=records()[ids[2]]
        revised={k:old[k] for k in ("timezone","start","end","repeatWeeks","repeatCount","version")}
        revised["title"]="Updated private commitment"
        send(ctx,origin,"/api/busy-blocks/"+ids[2],revised,"PUT")
        confirm(ids[2])
        expect(card(ids[2]).locator("h2")).to_have_text(revised["title"])
        expect(feedback(ids[2])).to_contain_text("已更新" if zh else "changed")
        focus(remove(ids[2]));assert records()[ids[2]]["title"]==revised["title"]
        # A committed deletion with a lost response and lost read initially
        # remains unknown. Check status later confirms absence without DELETE.
        page.route("**/api/busy-blocks",falseread,times=1)
        held=hold(pattern(ids[2]));confirm(ids[2]);request=route_ready(held)
        actual=request.fetch();assert actual.ok;request.abort("failed")
        unknown(ids[2]);assert ids[2] not in records()
        with page.expect_response(lambda r:r.url.endswith("/api/busy-blocks") and r.request.method=="GET" and r.ok):
            check(ids[2]).press("Enter")
        expect(card(ids[2])).to_have_count(0)
        focus(card(ids[3]).locator("[data-edit-busy]"))
        # If the user intentionally moves focus while the request is pending,
        # refresh of the private list must preserve their chosen navigation.
        held=hold(pattern(ids[3]));confirm(ids[3]);request=route_ready(held)
        link=page.locator('main a[href="/calendar"]')
        link.focus();request.continue_()
        expect(card(ids[3])).to_have_count(0);focus(link)
        # Normal continued removal, including the last row, leaves a useful
        # non-destructive focus target and empty-state action.
        for i,neighbor in [(ids[4],ids[5]),(ids[5],ids[6]),(ids[6],None)]:
            confirm(i);expect(card(i)).to_have_count(0)
            focus(card(neighbor).locator("[data-edit-busy]") if neighbor else page.locator("#new-busy"))
        assert records()=={}
        expect(page.locator(".list-blank")).to_be_visible()
        shot("04-empty")
        assert not errors,errors
        print(f"{w} {lang}: cancellation, guarded writes, committed/lost responses, persistent unknown status, verified retry, version conflict, retained deliberate focus and last row PASS",flush=True)
    finally:
        ctx.close()


def scope_boundary(browser,origin):
    # A delayed authenticated response may never redraw another account or
    # overwrite a subsequently opened route.
    a=browser.new_context(viewport={"width":390,"height":844},has_touch=True,reduced_motion="reduce")
    b=browser.new_context()
    try:
        ca,aid=register(a,origin,"First calendar owner")
        cb,bid=register(b,origin,"Second calendar owner")
        d=(datetime.now(timezone.utc)+timedelta(days=7)).date().isoformat()
        def create(context,title):
            return send(context,origin,"/api/busy-blocks",{"title":title,"timezone":"UTC","start":d+"T10:00:00Z","end":d+"T11:00:00Z","repeatWeeks":1,"repeatCount":1})["block"]["id"]
        first=create(a,"First account only");second=create(b,"Second account only")
        page=a.new_page();errors=[];page.on("pageerror",lambda e:errors.append(str(e)))
        page.goto(origin+"/busy?lang=en");expect(page.get_by_text("First account only",exact=True)).to_be_visible()
        def block_write(i):
            held=[]
            page.route("**/api/busy-blocks/"+i,lambda route:held.append(route),times=1)
            page.locator('[data-delete-busy="'+i+'"]').click()
            page.locator("dialog[open] button[value=ok]").click()
            for _ in range(150):
                if held:break
                page.wait_for_timeout(20)
            assert len(held)==1
            response=held[0].fetch();assert response.ok
            return held[0],response
        request,response=block_write(first)
        assert sign_in(a,origin,cb)==bid
        request.fulfill(response=response)
        # Scope checks may first surface an account-change screen; after a
        # fresh read the second user's only rule must be unchanged and visible.
        page.wait_for_function("()=>!document.querySelector('main')?.textContent.includes('First account only')")
        page.goto(origin+"/busy?lang=en")
        expect(page.get_by_text("Second account only",exact=True)).to_be_visible()
        assert [q["id"] for q in send(b,origin,"/api/busy-blocks",method="GET")["blocks"]]==[second]
        assert page.locator("#toast").inner_text()==""
        # Navigate away from the second account's in-flight confirmed write.
        request,response=block_write(second)
        page.locator('main a[href="/calendar"]').click()
        expect(page.get_by_role("heading",name="My calendar",exact=True)).to_be_visible()
        request.fulfill(response=response)
        assert page.get_by_role("heading",name="My calendar",exact=True).is_visible()
        assert not page.locator("[data-busy-id]").count()
        assert page.locator("#toast").inner_text()==""
        assert send(b,origin,"/api/busy-blocks",method="GET")["blocks"]==[]
        assert sign_in(a,origin,ca)==aid
        assert send(a,origin,"/api/busy-blocks",method="GET")["blocks"]==[]
        assert not errors,errors
        print("Delayed confirmed removal: account switch and intentional navigation retain their new view without stale data or success message PASS",flush=True)
    finally:
        a.close();b.close()

def same_account_recovery(browser,origin):
    ctx=browser.new_context(viewport={"width":390,"height":844},has_touch=True,is_mobile=True,locale="en-US",reduced_motion="reduce")
    try:
        register(ctx,origin,"Calendar owner")
        day=(datetime.now(timezone.utc)+timedelta(days=7)).date().isoformat()
        item=send(ctx,origin,"/api/busy-blocks",{"title":"Unconfirmed private commitment","timezone":"UTC","start":day+"T10:00:00Z","end":day+"T11:00:00Z","repeatWeeks":1,"repeatCount":1})["block"]["id"]
        page=ctx.new_page();errors=[];page.on("pageerror",lambda e:errors.append(str(e)));page.goto(origin+"/busy?lang=en")
        card=page.locator('[data-busy-id="'+item+'"]')
        remove=card.locator("[data-delete-busy]");expect(remove).to_be_visible()
        writes=[];held=[]
        page.on("request",lambda req:writes.append(req.url) if req.method=="DELETE" else None)
        page.route("**/api/busy-blocks/"+item,lambda route:held.append(route),times=1)
        remove.focus();page.keyboard.press("Enter")
        page.locator("dialog[open] button[value=ok]").press("Enter")
        for _ in range(150):
            if held:break
            page.wait_for_timeout(20)
        assert len(held)==1
        actual=held[0].fetch();assert actual.ok and actual.json()=={"ok":True}
        assert send(ctx,origin,"/api/busy-blocks",method="GET")["blocks"]==[]
        identity_attempts=[]
        def interrupt_identity(route):
            identity_attempts.append(route.request.url);route.abort("failed")
        page.route("**/api/me",interrupt_identity)
        held[0].fulfill(response=actual)
        guard=page.locator("#account-check")
        expect(guard.get_by_role("heading",name="Could not check your account")).to_be_visible()
        assert len(identity_attempts)>=2
        assert not card.is_visible(), "unverified account information must remain hidden"
        # The first write succeeded, but its identity verification failed.
        # Re-entering the same account must not expose an ordinary remove
        # button for the stale card. Reconcile through an explicit safe read.
        page.unroute("**/api/me",interrupt_identity)
        guard.get_by_role("button",name="Check again").press("Enter")
        expect(guard).to_have_count(0)
        check=card.locator("[data-check-busy]");expect(check).to_be_visible()
        expect(check).to_be_focused()
        assert check.evaluate(HIT) and not remove.count()
        expect(card.locator(".pill")).to_have_text("Status unknown")
        assert page.locator("#toast").inner_text()==""
        check.press("Enter");expect(card).to_have_count(0)
        expect(page.locator("#new-busy")).to_be_focused()
        assert len(writes)==1 and send(ctx,origin,"/api/busy-blocks",method="GET")["blocks"]==[]
        assert not errors,errors
        print("Confirmed DELETE followed by failed identity verification: same account recovery hides stale remove and reconciles via one safe read PASS",flush=True)
    finally:
        ctx.close()

if __name__=="__main__":
    with app() as origin,sync_playwright() as p:
        browser=p.chromium.launch(executable_path=CHROME,headless=True)
        try:
            profiles=[(w,h,lang) for w,h in ((320,760),(834,1194),(1440,900)) for lang in ("en","zh")]
            for profile in profiles:run(browser,origin,*profile)
            scope_boundary(browser,origin)
            same_account_recovery(browser,origin)
        finally:
            browser.close()
