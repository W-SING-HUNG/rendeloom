"""Actual appointment-link draft, creation replay and account safety checks."""
from pathlib import Path
from secrets import token_hex
import os,runpy,json
from playwright.sync_api import sync_playwright,expect
helper=runpy.run_path(str(Path(__file__).with_name("check-invitation-account-scope.py")));service=helper["service"]
PATH="/api/appointment-types"
def send(c,origin,path,data=None,method="GET"):return helper["send"](c,origin,path,data,method)
def run(browser,origin,size,lang,advanced=False):
 w,h=size;tr=lambda zh,en:zh if lang=="zh" else en
 c=browser.new_context(viewport={"width":w,"height":h},has_touch=w<1440,is_mobile=w<700,locale="zh-CN" if lang=="zh" else "en-US",timezone_id="UTC",reduced_motion="reduce")
 admin=browser.new_context();other=browser.new_context()
 try:
  credentials,owner=helper["register"](c,origin,"Alex");helper["sign_in"](admin,origin,credentials);other_credentials,other_id=helper["register"](other,origin,"Bailey")
  p=c.new_page();p.set_default_timeout(10000);calls=[];errors=[];dialogs=[]
  p.on("pageerror",lambda e:errors.append(str(e)))
  p.on("request",lambda r:calls.append((r.method,r.url,r.post_data_json if r.method in ("POST","PUT") else None)) if PATH in r.url else None)
  p.on("dialog",lambda d:(dialogs.append(d.type),d.dismiss()))
  def rows():return send(admin,origin,PATH)["types"]
  def schedule():return send(admin,origin,"/api/availability")["schedule"]
  def writes():return [x for x in calls if x[0] in ("POST","PUT","DELETE")]
  def posts():return [x for x in writes() if x[0]=="POST"]
  def nav(path):
   link=p.locator(f'#workbench-links a[href="{path}"]')
   if not link.is_visible():p.locator("#workspace-menu").click()
   link.click();p.wait_for_url("**"+path);expect(p.locator("main")).to_have_attribute("aria-busy","false")
  def back():
   p.go_back();expect(p.locator("main")).to_have_attribute("aria-busy","false")
  def key(loc):loc.focus();expect(loc).to_be_focused();p.keyboard.press("Enter")
  def shot(name):
   if os.getenv("TYPE_DRAFT_SCREENSHOTS"):p.screenshot(path=str(Path(os.environ["TYPE_DRAFT_SCREENSHOTS"])/f"{w}-{lang}-{name}.png"),animations="disabled")
  form=p.locator("#type-form");status=p.locator("#type-draft-status");save=form.locator("[type=submit]")
  def inp(name):return form.locator(f'[name="{name}"]')
  def open_fields():
   for detail in form.locator("details.booking-option-disclosure").all():
    if not detail.evaluate("e=>e.open"):detail.locator("summary").click()
  def values(name,duration="60"):
   inp("title").fill(name);inp("duration").fill(duration);open_fields()
   inp("location").fill(tr("二楼阅览室","Second-floor reading room"));inp("description").fill(tr("准备讨论提纲","Prepare discussion outline"))
   inp("bufferBefore").fill("15");inp("horizonDays").fill("45")
  def check_values(name,duration="60"):
   expect(inp("title")).to_have_value(name);expect(inp("duration")).to_have_value(duration)
   expect(inp("location")).to_have_value(tr("二楼阅览室","Second-floor reading room"))
   expect(inp("description")).to_have_value(tr("准备讨论提纲","Prepare discussion outline"))
   expect(inp("bufferBefore")).to_have_value("15");expect(inp("horizonDays")).to_have_value("45")
   assert form.locator("details[open]").count()==2
  def edit(typ):p.locator(f'[data-edit-type="{typ["id"]}"]').click();expect(form).to_be_visible()
  def close(discard=True):
   key(p.locator("#close-type"));dia=p.locator("dialog:modal");expect(dia).to_be_visible()
   if discard:key(dia.locator('button[value=ok]'));expect(form).to_have_count(0)
   else:p.keyboard.press("Escape");expect(dia).to_have_count(0);expect(form).to_be_visible()
  def submit(method,code=201):
   with p.expect_response(lambda r:r.request.method==method and PATH in r.url and r.status==code):key(save)
   expect(form).to_have_count(0);expect(p.locator("#new-type")).to_be_visible()
  # The first new editor includes its initial timezone, and all unfinished
  # raw values survive the natural path into Availability and browser return.
  p.goto(origin+"/appointment-types?lang="+lang,wait_until="networkidle")
  assert not rows() and schedule()["version"]==0
  p.locator("#new-type").click();new=tr("读书交流","Reading consultation")
  values(new,"");inp("timezone").select_option("Asia/Shanghai")
  close(False);check_values(new,"");assert not writes()
  key(p.locator('.workbench-subnav a[href="/availability"]'));p.wait_for_url("**/availability");expect(p.locator("#schedule-form")).to_be_visible()
  back();expect(form).to_be_visible();check_values(new,"");expect(inp("timezone")).to_have_value("Asia/Shanghai")
  expect(status).to_contain_text(tr("已恢复未保存","Unsaved changes restored"));assert not rows() and not writes()
  shot("new-restored-exact")
  inp("duration").fill("60");shot("new-restored")
  p.locator("#language-switch").click();expect(p.locator("html")).to_have_attribute("lang","en" if lang=="zh" else "zh-CN");expect(inp("title")).to_have_value(new)
  p.locator("#language-switch").click();expect(p.locator("html")).to_have_attribute("lang","zh-CN" if lang=="zh" else "en");check_values(new)
  # Save availability during the side visit. A stale first-link zone must
  # not overwrite the now explicitly saved real rule.
  key(p.locator('.workbench-subnav a[href="/availability"]'));expect(p.locator("#schedule-form")).to_be_visible()
  p.locator('#schedule-form select[name="timezone"]').select_option("UTC")
  # Ensure true persisted rule even when field equals its default.
  with p.expect_response(lambda r:r.ok and r.request.method=="PUT" and r.url.endswith("/api/availability")):p.locator('#schedule-form [type=submit]').click()
  expect(p.locator("#availability-draft-status")).to_have_text(tr("已保存","Saved"))
  saved_schedule=schedule();assert saved_schedule["version"]>0
  back();expect(form).to_be_visible();check_values(new);expect(inp("timezone")).to_have_count(0)
  submit("POST");assert len(rows())==1 and len(posts())==1 and schedule()==saved_schedule
  typ=rows()[0];assert typ["title"]==new and typ["duration"]==60
  saved_key=posts()[0][2]["creationKey"];assert len(saved_key)==128
  durable=p.evaluate("()=>JSON.stringify({url:location.href,local:{...localStorage},session:{...sessionStorage},history:history.state})")
  assert saved_key not in durable and saved_key not in p.locator("body").inner_text()
  # Existing type: all six edited fields, incomplete input and disclosure
  # states, language, explicit discard and dirty-only native refresh.
  edit(typ);changed=tr("新的交流安排","A revised consultation")
  values(changed,"75");inp("bufferBefore").fill("");inp("active").uncheck()
  key(p.locator('.workbench-subnav a[href="/bookings"]'));p.wait_for_url("**/bookings");back()
  expect(form).to_be_visible();expect(inp("title")).to_have_value(changed);expect(inp("bufferBefore")).to_have_value("");expect(inp("active")).not_to_be_checked()
  assert form.locator("details[open]").count()==2 and rows()[0]==typ
  expect(status).to_contain_text(tr("已恢复未保存","Unsaved changes restored"))
  shot("existing-restored-exact")
  inp("bufferBefore").fill("20");shot("existing-restored")
  with p.expect_event("dialog",predicate=lambda d:d.type=="beforeunload"):p.evaluate("()=>location.reload()")
  expect(inp("title")).to_have_value(changed);assert dialogs==["beforeunload"]
  p.locator("#language-switch").click();expect(p.locator("html")).to_have_attribute("lang","en" if lang=="zh" else "zh-CN")
  expect(inp("duration")).to_have_value("75")
  p.locator("#language-switch").click();expect(p.locator("html")).to_have_attribute("lang","zh-CN" if lang=="zh" else "en")
  submit("PUT",200);updated=rows()[0];assert updated["title"]==changed and updated["duration"]==75 and updated["bufferBefore"]==20 and not updated["active"] and updated["version"]==typ["version"]+1
  nav("/dashboard");back();expect(form).to_have_count(0)
  p.reload(wait_until="networkidle");assert dialogs==["beforeunload"] and len(writes())==2
  edit(updated);inp("title").fill("Discard this example");close(True);edit(updated);expect(inp("title")).to_have_value(updated["title"])
  key(p.locator("#close-type"));expect(form).to_have_count(0)
  if advanced:
   # True failed re-entry preserves same-tab work and in-place retry.
   edit(updated);inp("title").fill("Keep this example");nav("/dashboard")
   p.route("**"+PATH,lambda r:r.fulfill(status=503,json={"error":"Unavailable"}),times=1)
   nav("/appointment-types");expect(p.locator("#again")).to_be_visible();key(p.locator("#again"));expect(inp("title")).to_have_value("Keep this example")
   # Version competition while away: keep draft, block old CAS, reload explicitly.
   nav("/dashboard")
   live=rows()[0];concurrent=send(admin,origin,PATH+"/"+live["id"],{**live,"title":"Changed on another device"},"PUT")["type"]
   nav("/appointment-types");expect(inp("title")).to_have_value("Keep this example");expect(save).to_be_disabled()
   expect(status).to_contain_text(tr("其他页面已更新","changed on another page"));assert rows()[0]==concurrent
   shot("version-conflict");key(p.locator("#type-reload"));dia=p.locator("dialog:modal");expect(dia).to_be_visible();p.keyboard.press("Escape");expect(inp("title")).to_have_value("Keep this example")
   # An actual delayed reload cannot race with a second action or edit.
   def held_read():
    reads=[]
    p.route("**"+PATH,lambda r:reads.append(r) if r.request.method=="GET" else r.continue_(),times=1)
    return reads
   def wait_held(reads):
    for _ in range(100):
     if reads:break
     p.wait_for_timeout(25)
    assert len(reads)==1
   delayed=held_read();key(p.locator("#type-reload"));key(dia.locator('button[value=ok]'));wait_held(delayed)
   expect(form).to_have_attribute("aria-busy","true");expect(inp("title")).to_be_disabled();expect(p.locator("#type-reload")).to_be_disabled();expect(p.locator("#close-type")).to_be_disabled()
   delayed[0].fulfill(status=503,json={"error":"Unavailable"});expect(inp("title")).to_have_value("Keep this example");expect(inp("title")).to_be_enabled()
   expect(p.locator("#type-reload")).to_be_enabled();expect(save).to_be_disabled()
   key(p.locator("#type-reload"));key(dia.locator('button[value=ok]'));expect(inp("title")).to_have_value(concurrent["title"]);expect(save).to_be_enabled()
   # Actual version race in the mounted editor; no stale write.
   inp("title").fill("Old version input")
   changed_again=send(admin,origin,PATH+"/"+concurrent["id"],{**concurrent,"title":"Latest version"},"PUT")["type"]
   with p.expect_response(lambda r:r.status==409 and r.request.method=="PUT" and PATH in r.url):key(save)
   expect(save).to_be_disabled();expect(inp("title")).to_have_value("Old version input");assert rows()[0]==changed_again
   close(True)
   # The original type is archived remotely while dirty. No old editor can
   # resurrect it or make a new link without an explicit new action.
   edit(changed_again);inp("title").fill("Archive draft");nav("/dashboard")
   send(admin,origin,PATH+"/"+changed_again["id"],{},"DELETE");nav("/appointment-types")
   expect(form).to_have_count(0);assert not rows()
   # Lost response AFTER a genuine server create: reuse the exact key on user retry.
   p.locator("#new-type").click();lost_title=tr("弱网预约","Weak network booking");values(lost_title)
   held=[]
   def lost(route):
    assert route.request.method=="POST";res=route.fetch();assert res.status==201;held.append(route.request.post_data_json);route.abort("failed")
   p.route("**"+PATH,lost,times=1);key(save);expect(status).to_contain_text(tr("尚未确认保存结果","save result is not confirmed"))
   assert len(rows())==1 and len(held)==1
   expect(inp("title")).to_be_disabled();expect(save).to_be_enabled();shot("unknown-create")
   first_key=held[0]["creationKey"];count=len(posts())
   submit("POST",200);assert len(rows())==1 and len(posts())==count+1 and posts()[-1][2]["creationKey"]==first_key and posts()[-1][2]==held[0]
   # Pending request before actual dispatch: leave, return, no second request;
   # then allow the real request, with the old view now obsolete.
   p.locator("#new-type").click();values("Pending creation")
   pending=[];p.route("**"+PATH,lambda r:pending.append(r) if r.request.method=="POST" else r.continue_(),times=1)
   key(save)
   for _ in range(100):
    if pending:break
    p.wait_for_timeout(25)
   assert len(pending)==1;expect(save).to_be_disabled()
   p.keyboard.press("Enter");assert len(pending)==1
   nav("/dashboard");nav("/appointment-types");expect(form).to_be_visible()
   expect(inp("title")).to_have_value("Pending creation");expect(save).to_be_disabled()
   pending[0].continue_();expect(form).to_have_count(0);expect(p.locator("#new-type")).to_be_visible()
   assert len(rows())==2 and len([r for r in rows() if r["title"]=="Pending creation"])==1
   # Confirmed commit but held response: freshly read real ID matches the
   # pending operation. No revival or duplicate on return.
   p.locator("#new-type").click();values("Committed before response")
   late=[];p.route("**"+PATH,lambda r:late.append((r,r.fetch())) if r.request.method=="POST" else r.continue_(),times=1)
   key(save)
   for _ in range(100):
    if late:break
    p.wait_for_timeout(25)
   assert len(late)==1 and late[0][1].ok
   nav("/dashboard");nav("/appointment-types");expect(form).to_have_count(0)
   late[0][0].fulfill(response=late[0][1]);p.wait_for_timeout(200)
   assert len(rows())==3 and len([r for r in rows() if r["title"]=="Committed before response"])==1 and form.count()==0
   # Another explicitly created operation gets a new key. Its unknown
   # result can be checked without a second POST.
   p.locator("#new-type").click();values("Read only recovery")
   p.route("**"+PATH,lost,times=1);key(save);expect(status).to_contain_text(tr("尚未确认保存结果","save result is not confirmed"))
   count=len(posts());key(p.locator("#type-check-save"));expect(form).to_have_count(0);assert len(posts())==count and len(rows())==4
   assert posts()[-1][2]["creationKey"]!=first_key
   # A lost network request that never reaches the service also retains
   # the exact original operation. A delayed result check is strictly read-only.
   p.locator("#new-type").click();values("Unsent network example")
   p.route("**"+PATH,lambda r:r.abort("failed"),times=1);key(save)
   expect(status).to_contain_text(tr("尚未确认保存结果","save result is not confirmed"))
   assert len(rows())==4;first=posts()[-1][2];count=len(posts())
   delayed=held_read();key(p.locator("#type-check-save"));wait_held(delayed)
   expect(form).to_have_attribute("aria-busy","true");expect(save).to_be_disabled();expect(p.locator("#close-type")).to_be_disabled()
   p.keyboard.press("Enter");assert len(posts())==count
   delayed[0].continue_();expect(status).to_contain_text(tr("尚未找到对应","has not been found yet"))
   expect(save).to_be_enabled();assert len(rows())==4 and len(posts())==count
   submit("POST",201);assert len(rows())==5 and posts()[-1][2]==first
   # A definitive server validation rejection releases the operation for
   # actual input correction, rather than forcing a retry of invalid input.
   p.locator("#new-type").click();values("Corrected booking example")
   invalid_description="Invalid control\x01 example"
   inp("description").fill(invalid_description)
   # Some engines remove a control character during native text entry.
   # Test the actual validation response only after the rendered input and
   # subsequent real request both contain the prohibited character.
   if inp("description").input_value()!=invalid_description:
    assert inp("description").input_value()==invalid_description.replace("\x01","")
    inp("description").evaluate("(e,v)=>{e.value=v;e.dispatchEvent(new Event('input',{bubbles:true}));}",invalid_description)
   expect(inp("description")).to_have_value(invalid_description)
   count=len(posts())
   with p.expect_response(lambda r:r.request.method=="POST" and PATH in r.url and r.status==400):key(save)
   expect(inp("description")).to_be_enabled();expect(form.locator("[data-error]")).to_be_visible()
   assert len(rows())==5 and len(posts())==count+1 and posts()[-1][2]["description"]==invalid_description
   rejected=posts()[-1][2]["creationKey"];inp("description").fill("Corrected note")
   submit("POST",201);assert len(rows())==6 and posts()[-1][2]["creationKey"]!=rejected and posts()[-1][2]["description"]=="Corrected note"
   # Closing a keyed unknown result must also reload current records, not
   # return a stale list from before the genuinely committed request.
   p.locator("#new-type").click();values("Review committed creation")
   p.route("**"+PATH,lost,times=1);key(save);expect(status).to_contain_text(tr("尚未确认保存结果","save result is not confirmed"))
   count=len(posts());close(True);expect(p.locator(".type-card").filter(has_text="Review committed creation")).to_have_count(1)
   assert len(rows())==7 and len(posts())==count
   # Real account change while an unsaved private type is open.
   private=rows()[0];edit(private);inp("title").fill("Private unsaved booking example")
   p.evaluate("""()=>{window.oldTypeSeen=false;new MutationObserver(()=>{if(document.querySelector('#head .avatar')?.textContent.trim()==='B'&&(['Private unsaved booking example','Late private creation example'].includes(document.querySelector('#type-form [name=title]')?.value)||document.querySelector('.type-card')))window.oldTypeSeen=true;}).observe(document,{childList:true,subtree:true,characterData:true})}""")
   q=c.new_page();q.goto(origin+"/login?lang="+lang,wait_until="networkidle")
   q.locator("#auth-email").fill(other_credentials["email"]);q.locator("#auth-password").fill(other_credentials["password"]);q.locator("#authform [type=submit]").click();q.wait_for_url("**/dashboard*");q.close();p.bring_to_front()
   expect(p.locator("#head .avatar")).to_have_text("B");expect(p.locator("#account-check")).to_have_count(0);expect(form).to_have_count(0)
   expect(p.locator(".list-blank")).to_be_visible();assert not p.evaluate("window.oldTypeSeen")
   q=c.new_page();q.goto(origin+"/login?lang="+lang,wait_until="networkidle")
   q.locator("#auth-email").fill(credentials["email"]);q.locator("#auth-password").fill(credentials["password"]);q.locator("#authform [type=submit]").click();q.wait_for_url("**/dashboard*");q.close();p.bring_to_front()
   expect(p.locator("#head .avatar")).to_have_text("A");expect(p.locator("#account-check")).to_have_count(0);expect(form).to_have_count(0);assert len(rows())==7
   edit(private);expect(inp("title")).to_have_value(private["title"])
   # A genuine committed edit whose response disappears is resolved from
   # its current version and values by an explicit read, never a second PUT.
   inp("title").fill("Saved edit with lost response");held_edit=[]
   def lost_edit(route):
    assert route.request.method=="PUT";res=route.fetch();assert res.status==200;held_edit.append(res.json()["type"]);route.abort("failed")
   p.route("**"+PATH+"/"+private["id"],lost_edit,times=1);key(save)
   expect(status).to_contain_text(tr("尚未确认保存结果","save result is not confirmed"))
   assert len(held_edit)==1 and held_edit[0]["version"]==private["version"]+1
   count=len(writes());key(p.locator("#type-check-save"));expect(form).to_have_count(0)
   assert len(writes())==count and next(t for t in rows() if t["id"]==private["id"])==held_edit[0]
   # An authorized A request really committed, but its response is still
   # held when the authenticated account changes. B sees no A data at all.
   p.locator("#new-type").click();values("Late private creation example")
   late=[];p.route("**"+PATH,lambda r:late.append((r,r.fetch())) if r.request.method=="POST" else r.continue_(),times=1)
   key(save);wait_held(late);assert late[0][1].status==201 and len(rows())==8
   p.evaluate("window.oldTypeSeen=false")
   q=c.new_page();q.goto(origin+"/login?lang="+lang,wait_until="networkidle")
   q.locator("#auth-email").fill(other_credentials["email"]);q.locator("#auth-password").fill(other_credentials["password"]);q.locator("#authform [type=submit]").click();q.wait_for_url("**/dashboard*");q.close();p.bring_to_front()
   expect(p.locator("#head .avatar")).to_have_text("B");expect(p.locator("#account-check")).to_have_count(0)
   expect(form).to_have_count(0);expect(p.locator(".list-blank")).to_be_visible()
   late[0][0].fulfill(response=late[0][1]);p.wait_for_timeout(200)
   expect(p.locator(".list-blank")).to_be_visible();assert not p.evaluate("window.oldTypeSeen")
   assert not send(other,origin,PATH)["types"] and len(rows())==8
  assert not errors,errors
  print(size,lang,"first-zone, new/edit draft, raw fields, language, explicit close, dirty warning, save once" + ("; conflict/archive/locked checks/network unknown/replay/pending/late/input correction/identity/committed edit/late account switch" if advanced else ""),flush=True)
 finally:other.close();admin.close();c.close()

if __name__=="__main__":
 with sync_playwright() as pw:
  b=pw.chromium.launch(executable_path=service["CHROME"])
  profiles=[(size,lang) for size in ((320,720),(390,844),(834,1194),(1194,834),(1440,900)) for lang in ("zh","en")]
  if os.getenv("TYPE_DRAFT_ADVANCED"):profiles=[p for p in profiles if p[0][0] in (320,1440)]
  if os.getenv("TYPE_DRAFT_SMOKE"):profiles=profiles[:1]
  for size,lang in profiles:
   with service["application"]() as origin:run(b,origin,size,lang,size[0] in (320,1440))
  b.close()
