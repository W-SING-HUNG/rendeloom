"""Exercise single-use team invitations against real local membership records."""
from pathlib import Path
import runpy
from playwright.sync_api import sync_playwright, expect

helpers = runpy.run_path(str(Path(__file__).with_name("check-invitation-account-scope.py")))
service, register, send = helpers["service"], helpers["register"], helpers["send"]
clipboard = runpy.run_path(str(Path(__file__).with_name("check-sensitive-account-delivery.py")))


def run(browser, origin, width, height, lang):
    zh = lang == "zh"
    ctx = browser.new_context(viewport={"width": width, "height": height}, has_touch=width < 1000,
                              is_mobile=width < 700, locale="zh-CN" if zh else "en-US",
                              timezone_id="UTC", reduced_motion="reduce")
    guest = browser.new_context()
    try:
        _, owner = register(ctx, origin, "Workshop organizer")
        register(guest, origin, "Invited reader")
        wid = send(ctx, origin, "/api/workspaces", {"name": "Reading circle"})["workspace"]["id"]
        base = "/api/workspaces/" + wid
        page = ctx.new_page()
        errors, writes = [], []
        page.on("pageerror", lambda err: errors.append(str(err)))
        def monitor(request):
            if request.url.startswith(origin + base + "/invites") and request.method in ("POST", "DELETE"):
                writes.append(request.method)
        page.on("request", monitor)
        page.goto(origin + "/workspaces/" + wid + "?lang=" + lang, wait_until="networkidle")
        create = page.locator("#team-invite-form [type=submit]")
        check = page.locator("#team-check-invites")
        field = page.locator("#team-invite-url")
        copy = page.locator("#team-copy")
        message = page.locator("#team-invite-feedback")
        name = page.locator("#team-rename [name=name]")
        outstanding = lambda: {i["id"] for i in send(ctx, origin, base, method="GET")["invites"]}
        receipt = lambda rid: page.locator('[data-revoke="' + rid + '"]')
        def focus(control):
            expect(control).to_be_focused()
            assert control.evaluate("""e=>{const r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;
                return x>=0&&x<innerWidth&&y>=0&&y<innerHeight&&e.contains(document.elementFromPoint(x,y));}""")
            assert page.evaluate("document.documentElement.scrollWidth<=innerWidth+1")
        def mint():
            with page.expect_response(lambda r: r.url == origin + base + "/invites" and r.ok) as event:
                create.press("Enter")
            return event.value.json()
        def revoke(rid):
            receipt(rid).press("Enter")
            box=page.locator("dialog[open]")
            expect(box.locator("[value=cancel]")).to_be_focused()
            box.locator("[value=ok]").press("Enter")
        def waitheld(routes):
            for _ in range(100):
                if routes:return routes[0]
                page.wait_for_timeout(20)
            raise AssertionError("Real operation never reached the browser.")
        def reject_read(r):
            assert r.request.method == "GET"; r.abort("failed")
        # A successful write followed by a lost roster read still has a
        # usable same-owner receipt. Retrying a read never creates a link.
        name.fill("Unsaved team title")
        page.route("**" + base, reject_read)
        initial = mint(); iid = initial["invitation"]["id"]
        expect(check).to_be_visible(); focus(check)
        expect(message).to_contain_text("邀请已创建" if zh else "Invitation created")
        assert outstanding() == {iid} and writes == ["POST"] and field.count() == 0
        expect(create).to_be_disabled()
        check.press("Enter")
        expect(message).to_contain_text("暂时无法读取" if zh else "could not be loaded")
        focus(check)
        page.unroute("**" + base, reject_read)
        check.press("Enter"); focus(copy)
        assert initial["token"] in field.input_value() and writes == ["POST"]
        expect(name).to_have_value("Unsaved team title")
        # A confirmed revocation removes the action immediately without
        # depending on a second read or clearing unrelated drafts.
        reads = []
        def extra_read(r):
            reads.append(r.request.method); reject_read(r)
        page.route("**" + base, extra_read)
        revoke(iid)
        expect(message).to_have_text("邀请已撤销。" if zh else "Invitation revoked.")
        focus(create); expect(name).to_have_value("Unsaved team title")
        assert not outstanding() and not field.count() and not receipt(iid).count()
        assert not reads and writes == ["POST", "DELETE"]
        page.unroute("**" + base, extra_read)

        # Both interrupted-before-commit and committed-but-response-lost
        # are resolved by reading, without replaying DELETE or losing focus.
        actual = mint(); iid = actual["invitation"]["id"]; expect(copy).to_be_visible()
        for committed in (False, True):
            pending = []
            pattern = "**" + base + "/invites/" + iid
            page.route(pattern, lambda r: pending.append(r), times=1)
            n_before = len(writes)
            revoke(iid); request = waitheld(pending)
            expect(create).to_be_disabled()
            if committed:
                result = request.fetch(); assert result.ok and result.json() == {"ok": True}
            request.abort("failed")
            expect(check).to_be_visible(); focus(check)
            assert not copy.count() and not field.count() and not receipt(iid).count()
            assert (iid not in outstanding()) == committed
            check.press("Enter")
            if committed:
                expect(message).to_have_text("此邀请已不能使用。" if zh else "This invitation is no longer active.")
                assert not copy.count() and not field.count(); focus(create)
            else:
                expect(message).to_have_text("此邀请仍然有效。" if zh else "This invitation is still active.")
                assert actual["token"] in field.input_value(); focus(receipt(iid))
            assert writes[n_before:] == ["DELETE"]

        # A malformed 2xx cannot make an invented link visible. The underlying
        # write really succeeds; reconciliation lists it but cannot recover a
        # secret the client never received, and never issues another POST.
        pattern = "**" + base + "/invites"
        real_iids = []
        def partial(r):
            actual = r.fetch(); assert actual.ok
            real_iids.append(actual.json()["invitation"]["id"])
            r.fulfill(status=201, headers={"Content-Type":"application/json","X-RL-Account":owner},json={"invitation":{}})
        page.route(pattern, partial, times=1)
        n_before = len(writes); create.press("Enter"); expect(check).to_be_visible()
        check.press("Enter"); focus(create)
        assert outstanding() == set(real_iids) and writes[n_before:] == ["POST"]
        assert field.count() == 0 and receipt(real_iids[0]).count() == 1
        expect(message).to_contain_text("未取得链接" if zh else "without a link")
        revoke(real_iids[0]); expect(receipt(real_iids[0])).to_have_count(0)

        # Incomplete roster data cannot be interpreted as proof of revocation.
        actual = mint(); iid = actual["invitation"]["id"]; expect(copy).to_be_visible()
        def incomplete_roster(r):
            r.fulfill(status=200, headers={"Content-Type":"application/json","X-RL-Account":owner},
                      json={"workspace":{"id":wid,"role":"owner"},"invites":[{}]})
        page.route("**"+base,incomplete_roster,times=1)
        copy.press("Enter"); expect(check).to_be_visible()
        assert not field.count() and iid in outstanding()
        check.press("Enter"); focus(copy); assert actual["token"] in field.input_value()
        revoke(iid);expect(receipt(iid)).to_have_count(0)
        # Another real account consumes the single-use invitation. The owner
        # cannot copy it again from an out-of-date page.
        page.locator("#team-invite-form select").select_option("viewer")
        actual = mint(); expect(copy).to_be_visible()
        guestpage=guest.new_page(); guestpage.goto(field.input_value())
        guestpage.locator("#team-accept [type=submit]").click()
        expect(guestpage.locator("#team-members")).to_be_visible()
        assert guestpage.locator("#team-invite-form").count()==0 and not outstanding()
        ctx.grant_permissions(["clipboard-read","clipboard-write"],origin=origin)
        clipboard["clipboard_reset"](page)
        copy.press("Enter")
        expect(message).to_have_text("此邀请已不能使用。" if zh else "This invitation is no longer active.")
        assert clipboard["clipboard_still_reset"](page) and not field.count()
        focus(create); assert not errors, errors
        print(f"{width}px {lang}: real creation, revocation, uncertain writes, malformed success, visitor join and consumed-link copy passed.",flush=True)
    finally:
        ctx.close(); guest.close()



def delayed(browser, origin):
    ctx=browser.new_context(viewport={"width":390,"height":844},has_touch=True,is_mobile=True)
    try:
        _,owner=register(ctx,origin,"Owner")
        first,second=[send(ctx,origin,"/api/workspaces",{"name":title})["workspace"]["id"]
                      for title in ("First team","Second team")]
        base="/api/workspaces/"+first
        page=ctx.new_page()
        page.goto(origin+"/workspaces/"+first+"?lang=en",wait_until="networkidle")
        form=page.locator("#team-invite-form")
        create=form.locator("[type=submit]");field=page.locator("#team-invite-url")
        feedback=page.locator("#team-invite-feedback")
        blocked=[]
        def hold(r):
            actual=r.fetch(); assert actual.ok
            blocked.append((r,actual))
        def mint_waiting():
            blocked.clear();page.route("**"+base+"/invites",hold,times=1)
            create.press("Enter")
            for _ in range(100):
                if blocked:break
                page.wait_for_timeout(20)
            assert len(blocked)==1
            form.evaluate("e=>e.requestSubmit()")
            expect(create).to_be_disabled()
            return blocked[0]
        # A real POST is done but its response is late. Revocation elsewhere
        # before that response must not briefly disclose its already-dead link.
        r,result=mint_waiting();payload=result.json();iid=payload["invitation"]["id"]
        send(ctx,origin,base+"/invites/"+iid,{},method="DELETE")
        page.evaluate("""key=>{window.sawDead=false;
            new MutationObserver(()=>{for(const e of document.querySelectorAll('input'))
            if(e.value.includes(key))window.sawDead=true}).observe(document.body,{childList:true,subtree:true})}""",payload["token"])
        r.fulfill(response=result)
        expect(feedback).to_have_text("This invitation is no longer active.")
        assert not field.count() and not page.evaluate("window.sawDead")
        assert send(ctx,origin,base,method="GET")["invites"]==[]
        # Navigate via the application to a second team while the original
        # POST is in flight. Its account is unchanged but its team is not.
        r,result=mint_waiting()
        page.locator(".team-crumb a").click()
        page.locator('a.team-space[href="/workspaces/'+second+'"]').click()
        expect(page.locator("h1")).to_have_text("Second team")
        r.fulfill(response=result)
        expect(create).to_be_enabled()
        assert len(send(ctx,origin,base,method="GET")["invites"])==1
        assert send(ctx,origin,"/api/workspaces/"+second,method="GET")["invites"]==[]
        assert not field.count() and page.locator("[data-revoke]").count()==0
        # The owner loses the actual space while a receipt is still pending.
        page.goto(origin+"/workspaces/"+first+"?lang=en",wait_until="networkidle")
        r,result=mint_waiting();send(ctx,origin,base,{},method="DELETE")
        r.fulfill(response=result)
        expect(page.get_by_role("heading",name="This team space is no longer available")).to_be_visible()
        assert not form.count() and not field.count()
        print("Expired in-flight invite, duplicate submission, same-account team navigation and deleted workspace: stale delivery blocked.",flush=True)
    finally:ctx.close()


def same_owner_after_disconnect(browser, origin):
    ctx=browser.new_context(viewport={"width":390,"height":844},has_touch=True,is_mobile=True)
    try:
        register(ctx,origin,"Team owner")
        wid=send(ctx,origin,"/api/workspaces",{"name":"Morning club"})["workspace"]["id"]
        base="/api/workspaces/"+wid
        page=ctx.new_page();page.goto(origin+"/workspaces/"+wid+"?lang=en",wait_until="networkidle")
        create=page.locator("#team-invite-form [type=submit]");check=page.locator("#team-check-invites")
        field=page.locator("#team-invite-url")
        reads=[];writes=[];held=[]
        def reject_identity(r):reads.append(r.request.method);r.abort("failed")
        def capture(r):held.append((r,r.fetch()))
        def wait_release():
            for _ in range(100):
                if held:break
                page.wait_for_timeout(20)
            r,actual=held.pop();assert actual.ok
            writes.append(r.request.method)
            page.route("**/api/me",reject_identity);r.fulfill(response=actual)
            guard=page.locator("#account-check")
            expect(guard.get_by_role("heading",name="Could not check your account")).to_be_visible()
            assert not field.is_visible()
            page.unroute("**/api/me",reject_identity)
            guard.get_by_role("button",name="Check again").press("Enter")
            expect(guard).to_have_count(0);expect(check).to_be_visible();expect(check).to_be_focused()
            expect(create).to_be_disabled();assert field.count()==0
            before=len(writes);check.press("Enter");assert len(writes)==before
            expect(check).to_have_count(0)
            return actual.json()
        page.route("**"+base+"/invites",capture,times=1);create.press("Enter")
        result=wait_release()
        iid=result["invitation"]["id"];revoke=page.locator('[data-revoke="'+iid+'"]')
        expect(revoke).to_be_visible();assert not field.count()
        assert [v["id"] for v in send(ctx,origin,base,method="GET")["invites"]]==[iid]
        page.route("**"+base+"/invites/"+iid,capture,times=1)
        revoke.press("Enter");page.locator("dialog[open] [value=ok]").press("Enter")
        assert wait_release()=={"ok":True}
        expect(page.locator("#team-invite-feedback")).to_have_text("This invitation is no longer active.")
        assert not revoke.count() and send(ctx,origin,base,method="GET")["invites"]==[]
        assert writes==["POST","DELETE"] and reads
        print("Confirmed creation and revocation with failed identity verification: same owner resumed with a focused read-only check and actual membership state.",flush=True)
    finally:ctx.close()


if __name__ == "__main__":
    with sync_playwright() as p:
        browser=p.chromium.launch(executable_path=service["CHROME"])
        try:
            for w,h in [(320,760),(834,1194),(1440,900)]:
                for lang in ["zh","en"]:
                    with service["application"]() as origin:run(browser,origin,w,h,lang)
            with service["application"]() as origin:delayed(browser,origin)
            with service["application"]() as origin:same_owner_after_disconnect(browser,origin)
        finally:
            browser.close()
