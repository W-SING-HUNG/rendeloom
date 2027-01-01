"""Exercise the ordinary create path on a private local HTTP origin without Web Crypto digest."""
from contextlib import contextmanager
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit
from urllib.request import urlopen
from pathlib import Path
from secrets import token_hex
import os,subprocess,socket,time
from playwright.sync_api import sync_playwright,expect
ROOT=Path(__file__).resolve().parents[1]
PATH="/api/appointment-types"

@contextmanager
def local_http():
    # Bind only the isolated test process to loopback; no public LAN listener.
    with TemporaryDirectory(prefix="rendeloom-http-context-") as tmp:
        with socket.socket() as sock:
            sock.bind(("127.0.0.1",0));port=sock.getsockname()[1]
        origin=f"http://rendeloom-lan.test:{port}"
        server=subprocess.Popen(["node","server/start.mjs"],cwd=ROOT,env={**os.environ,"HOST":"127.0.0.1","PORT":str(port),"PUBLIC_ORIGIN":origin,"DATABASE_PATH":str(Path(tmp)/"fixture.sqlite")})
        try:
            for _ in range(100):
                try:
                    if urlopen(f"http://127.0.0.1:{port}/healthz",timeout=1).status==200:break
                except OSError:time.sleep(.1)
            else:raise RuntimeError("Local service did not start")
            yield origin
        finally:
            server.terminate();server.wait(timeout=8)

def actual_response(route):
    # Resolve just this synthetic host to the real loopback fixture; the
    # browser still uses its real HTTP origin, cookies, and security context.
    u=urlsplit(route.request.url)
    target=f"http://127.0.0.1:{u.port}"+u.path+("?" + u.query if u.query else "")
    return route.fetch(url=target,headers=route.request.all_headers(),max_redirects=0)

def run(browser,origin,size,lang):
    w,h=size;tr=lambda zh,en:zh if lang=="zh" else en
    c=browser.new_context(viewport={"width":w,"height":h},has_touch=w<1440,is_mobile=w<700,locale="zh-CN" if lang=="zh" else "en-US",reduced_motion="reduce")
    c.route(origin+"/**",lambda route:route.fulfill(response=actual_response(route)))
    try:
        p=c.new_page();p.goto(origin+"/",wait_until="networkidle")
        conditions=p.evaluate("()=>({secure:isSecureContext,subtle:typeof crypto.subtle,random:typeof crypto.getRandomValues})")
        assert conditions=={"secure":False,"subtle":"undefined","random":"function"},conditions
        registered=p.evaluate("""email=>fetch('/api/auth/register',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:'Alex',email,password:'Garden Lantern Forest 2028!'})}).then(r=>r.status)""",token_hex(8)+"@example.test")
        assert registered==201
        p.goto(origin+"/appointment-types?lang="+lang,wait_until="networkidle")
        posts=[];errors=[]
        p.on("request",lambda r:posts.append(r.post_data_json) if r.method=="POST" and r.url.endswith(PATH) else None)
        p.on("pageerror",lambda e:errors.append(str(e)))
        form=p.locator("#type-form")
        rows=lambda:p.evaluate("async()=>{const r=await fetch('/api/appointment-types');return (await r.json()).types}")
        def new(title):
            p.locator("#new-type").click();form.locator('[name="title"]').fill(title)
        def normal(title,expected):
            new(title)
            with p.expect_response(lambda r:r.request.method=="POST" and r.url.endswith(PATH) and r.status==201):
                form.locator('[type="submit"]').click()
            expect(form).to_have_count(0);expect(p.locator("#new-type")).to_be_visible()
            assert len(rows())==expected and len(posts)==expected
        normal(tr("读书交流","Reading consultation"),1)
        lost_title=tr("周末会面","Weekend meeting");new(lost_title)
        committed=[]
        def lost(route):
            assert route.request.method=="POST"
            response=actual_response(route);assert response.status==201
            committed.append(response.json()["type"]);route.abort("failed")
        p.route("**"+PATH,lost,times=1);form.locator('[type="submit"]').click()
        expect(p.locator("#type-draft-status")).to_contain_text(tr("尚未确认是否保存成功","save result is not confirmed"))
        expect(form.locator('[type="submit"]')).to_have_count(0)
        expect(form.locator('[name="title"]')).to_be_disabled()
        assert len(rows())==2 and len(committed)==1 and len(posts)==2
        review=p.locator("#type-review-links");review.focus();p.keyboard.press("Enter")
        dia=p.locator("dialog:modal");expect(dia).to_be_visible();p.keyboard.press("Escape")
        expect(form).to_be_visible();assert len(posts)==2
        # A direct submit event cannot recreate a link even without a button;
        # the actual user-level review action remains available.
        form.evaluate("f=>f.requestSubmit()");assert len(posts)==2
        link=p.locator('.workbench-subnav a[href="/bookings"]');link.click();p.wait_for_url("**/bookings")
        p.go_back();expect(review).to_be_visible();expect(form.locator('[type="submit"]')).to_have_count(0)
        assert len(rows())==2 and len(posts)==2
        # Explicit review loads actual latest records. A failed read only
        # exposes a read retry, never a write retry or false saved notice.
        review.click();expect(dia).to_be_visible()
        p.route("**"+PATH,lambda r:r.fulfill(status=503,json={"error":"Unavailable"}),times=1)
        dia.locator('button[value="ok"]').click();expect(p.locator("#type-list-retry")).to_be_visible()
        expect(p.locator("main")).not_to_contain_text(tr("预约链接已保存","The booking link was saved"))
        p.locator("#type-list-retry").click();expect(p.locator(".type-card")).to_have_count(2)
        expect(p.locator(".type-card").filter(has_text=lost_title)).to_have_count(1)
        assert len(posts)==2 and len(rows())==2
        normal(tr("月度讨论","Monthly discussion"),3)
        # The other possible outcome is the request never getting to the
        # service. It remains unkeyed and cannot be blindly retried either.
        new(tr("未送达的安排","Unsent arrangement"))
        p.route("**"+PATH,lambda r:r.abort("failed"),times=1);form.locator('[type="submit"]').click()
        expect(review).to_be_visible();expect(form.locator('[type="submit"]')).to_have_count(0)
        assert len(rows())==3 and len(posts)==4
        review.click();dia.locator('button[value="ok"]').click();expect(p.locator(".type-card")).to_have_count(3)
        assert len(posts)==4 and not errors,errors
        assert all("creationKey" not in payload for payload in posts)
        assert p.evaluate("()=>document.documentElement.scrollWidth<=innerWidth+1")
        print(size,lang,"actual non-secure HTTP: ordinary save, lost committed/uncommitted response, no write retry, fresh list review, deliberate new create",flush=True)
    finally:c.close()

if __name__=="__main__":
    with sync_playwright() as pw:
        b=pw.chromium.launch(executable_path=os.environ.get("CHROME_BIN"))
        profiles=[(size,lang) for size in ((320,720),(834,1194),(1440,900)) for lang in ("zh","en")]
        if os.getenv("HTTP_CONTEXT_SMOKE"):profiles=profiles[:1]
        for size,lang in profiles:
            with local_http() as origin:run(b,origin,size,lang)
        b.close()
