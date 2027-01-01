"""Shared component keyboard, form and route lifecycle regressions.

Uses an isolated app with synthetic records. Clipboard failure is deliberately
simulated; all server requests and user interface interactions are real.
"""
from datetime import datetime,timedelta,timezone
from pathlib import Path
from tempfile import TemporaryDirectory
from secrets import token_hex
from playwright.sync_api import sync_playwright, expect
import os,sys,shutil,socket,subprocess,time,urllib.request,json

ROOT=Path(__file__).resolve().parents[1]
FIRST='--first' in sys.argv
CHROME=os.environ.get('CHROME_BIN') or shutil.which('google-chrome') or shutil.which('chromium')
assert CHROME,'Use the installed Chromium via CHROME_BIN.'
PASSWORD='Distinct Synthetic Modal Testing 720! Cedar'
PROFILES=((320,720,True),) if FIRST else ((320,720,True),(834,1194,True),(1440,900,False))
GEO="""e=>{const r=e.getBoundingClientRect(), v=window.visualViewport,h=v?.height||innerHeight,w=v?.width||innerWidth,t=v?.offsetTop||0,l=v?.offsetLeft||0,x=r.x+r.width/2,y=r.y+r.height/2,k=x>=l&&x<l+w&&y>=t&&y<t+h?document.elementFromPoint(x,y):null,c=getComputedStyle(e),o=c.outlineStyle==='none'?0:Math.max(0,(parseFloat(c.outlineWidth)||0)+(parseFloat(c.outlineOffset)||0));return {rect:[r.x,r.y,r.width,r.height],focused:e===document.activeElement,visible:e.matches(':focus-visible'),centerHit:k===e||!!k&&e.contains(k),full:r.x>=l-.5&&r.y>=t-.5&&r.right<=l+w+.5&&r.bottom<=t+h+.5,outlineFull:r.x-o>=l-.5&&r.y-o>=t-.5&&r.right+o<=l+w+.5&&r.bottom+o<=t+h+.5};}"""
ACTIVE="""()=>{let e=document.activeElement;return {tag:e?.tagName,id:e?.id,inDialog:!!e?.closest('dialog[open]')};}"""
results=[]
def save(r):
 results.append(r)
 print(r['profile'],r['case'],{k:v for k,v in r.items() if k not in ('case','profile','keyboardTraversal')},flush=True)

with TemporaryDirectory(prefix='rendeloom-component-review-') as temp:
 temp=Path(temp)
 with socket.socket() as sock:sock.bind(('127.0.0.1',0));port=sock.getsockname()[1]
 base=f'http://127.0.0.1:{port}'
 server=subprocess.Popen(['node','server/start.mjs'],cwd=ROOT,env={**os.environ,'HOST':'127.0.0.1','PORT':str(port),'DATABASE_PATH':str(temp/'db.sqlite'),'PUBLIC_ORIGIN':base},stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
 try:
  for _ in range(100):
   try:
    if urllib.request.urlopen(base+'/healthz',timeout=.5).status==200:break
   except OSError:time.sleep(.1)
  else:raise RuntimeError('Local server unavailable')
  with sync_playwright() as p:
   browser=p.chromium.launch(executable_path=CHROME,headless=True)
   for lang in (('en',) if FIRST else ('en','zh')):
    for w,h,touch in PROFILES:
     profile=f'{lang}-{w}';cfg=dict(viewport={'width':w,'height':h},device_scale_factor=1,has_touch=touch,is_mobile=touch,locale='en-US' if lang=='en' else 'zh-CN',timezone_id='UTC',reduced_motion='reduce')
     ctx=browser.new_context(**cfg);page=ctx.new_page();errors=[];writes=[];reads=[];pending_requests=set()
     page.on('pageerror',lambda e:errors.append(str(e)))
     def record_request(r):
      pending_requests.add(r)
      if r.method in ('GET','HEAD'):reads.append(r.url)
      else:writes.append((r.method,r.url))
     page.on('request',record_request)
     page.on('requestfinished',lambda r:pending_requests.discard(r))
     page.on('requestfailed',lambda r:pending_requests.discard(r))
     page.set_default_timeout(12000)
     headers={'Origin':base,'Content-Type':'application/json','X-RL-Language':lang}
     def req(path,data=None,method='GET'):
      r=ctx.request.fetch(base+path,data=data,method=method,headers=headers);assert r.ok,(profile,path,r.status);return r.json()
     def visit(path):
      r=page.goto(base+path+('?lang='+lang),wait_until='networkidle');assert r.ok
      page.locator('main[aria-busy=false] h1').wait_for()
     def overflow():return page.evaluate('()=>[document.documentElement.clientWidth,document.documentElement.scrollWidth]')
     def kbutton(loc):loc.focus();loc.press('Enter')
     email=f'components-{lang}-{w}-{token_hex(3)}@example.test'
     req('/api/auth/register',{'name':'Synthetic component reviewer','email':email,'password':PASSWORD},'POST')
     visit('/account')
     # Same-page navigation must not accidentally remount the entire route and
     # discard ordinary unsaved data. Use the actual keyboard-activated link.
     draft=page.locator('#profile-edit input[name=name]');draft.fill('Unsubmitted profile draft')
     prior=len(reads);jump=page.locator('.account-jumps a[href="#account-sessions-section"]');kbutton(jump)
     page.wait_for_timeout(300);page.locator('main[aria-busy=false] h1').wait_for()
     preserved=draft.input_value()=='Unsubmitted profile draft';jump_focus=page.locator('#account-sessions-section h2').evaluate(GEO)
     save({'profile':profile,'case':'account-section-anchor','draftPreserved':preserved,'sameRouteReads':len(reads)-prior,'headingFocus':jump_focus,'urlHasFragment':'#' in page.url})
     assert preserved and jump_focus['focused'] and jump_focus['centerHit'] and len(reads)==prior
     # The initial optional calendar precheck runs after a debounce. Hold its
     # actual successful server response so the same-page skip is exercised
     # during the request, then again after its required account verification.
     calendar_reply=[]
     def hold_calendar(route):
      assert route.request.method=='POST'
      response=route.fetch();assert response.ok
      calendar_reply.append((route,response))
     page.route('**/api/calendar/conflicts',hold_calendar,times=1)
     # Only the new document's outstanding work belongs to this checkpoint;
     # retain the complete read/write history for the exact-count assertions.
     pending_requests.clear()
     r=page.goto(base+'/new?lang='+lang,wait_until='domcontentloaded');assert r.ok
     page.locator('main[aria-busy=false] h1').wait_for()
     draft=page.locator('#create input[name=title]');draft.fill('Unsubmitted activity draft')
     form_node=page.locator('#create').element_handle();input_node=draft.element_handle()
     for _ in range(240):
      if calendar_reply and not any(r.url!=base+'/api/calendar/conflicts' for r in pending_requests):break
      page.wait_for_timeout(40)
     assert len(calendar_reply)==1 and not any(r.url!=base+'/api/calendar/conflicts' for r in pending_requests),(profile,'unsettled initial page requests',[r.url for r in pending_requests])
     def unchanged_form():
      return form_node.evaluate("e=>e.isConnected&&e===document.querySelector('#create')") and input_node.evaluate("e=>e.isConnected&&e===document.querySelector('#create input[name=title]')") and draft.input_value()=='Unsubmitted activity draft'
     prior=len(reads);prior_writes=len(writes);url=page.url;skip=page.locator('a.skip');kbutton(skip)
     page.wait_for_timeout(300);page.locator('main[aria-busy=false] h1').wait_for()
     mainfocus=page.evaluate('()=>document.activeElement===document.querySelector("main")')
     assert unchanged_form() and mainfocus and page.url==url and len(reads)==prior and len(writes)==prior_writes
     with page.expect_response(lambda r:r.url==base+'/api/me' and r.request.method=='GET' and r.status==200):
      calendar_reply[0][0].fulfill(response=calendar_reply[0][1])
     expected_calendar='No conflicts found in 2 checked times.' if lang=='en' else '已查看 2 个时段，未发现冲突。'
     page.locator('[data-calendar-check-status]').get_by_text(expected_calendar,exact=True).wait_for()
     # The real successful identity response has arrived; allow its request
     # listener to run before checking the exact request history.
     for _ in range(50):
      if reads[prior:]:break
      page.wait_for_timeout(20)
     mainfocus=page.evaluate('()=>document.activeElement===document.querySelector("main")')
     assert unchanged_form() and mainfocus and page.url==url
     assert reads[prior:]==[base+'/api/me'] and len(writes)==prior_writes,(profile,'calendar precheck verification',reads[prior:],writes[prior_writes:])
     save({'profile':profile,'case':'skip-link-during-calendar-check','draftPreserved':True,'mainFocus':mainfocus,'sameForm':True,'sameRouteReads':0,'calendarIdentityChecks':1})
     # Once the independent precheck has settled, the same keyboard skip must
     # initiate exactly zero requests of any kind and preserve the actual DOM.
     draft.focus();prior=len(reads);prior_writes=len(writes);kbutton(skip)
     page.wait_for_timeout(300);page.locator('main[aria-busy=false] h1').wait_for()
     kept=unchanged_form();mainfocus=page.evaluate('()=>document.activeElement===document.querySelector("main")')
     save({'profile':profile,'case':'skip-link-filled-form','draftPreserved':kept,'mainFocus':mainfocus,'sameForm':kept,'sameRouteReads':len(reads)-prior,'urlHasFragment':'#' in page.url})
     assert kept and mainfocus and page.url==url and len(reads)==prior and len(writes)==prior_writes
     visit('/account')
     # Actual destructive submit via keyboard opens native confirm. Both Escape
     # and Cancel must cancel; check return focus only after form has re-enabled.
     disclosure=page.locator('details.danger > summary')
     if not page.locator('#delete').is_visible():kbutton(disclosure)
     field=page.locator('#delete input[name=password]');field.fill(PASSWORD)
     submit=page.locator('#delete button[type=submit]')
     initial_writes=len(writes)
     kbutton(submit);dialog=page.locator('dialog[open]');dialog.wait_for()
     assert dialog.get_attribute('aria-label')
     detail_id=dialog.get_attribute('aria-describedby');description=dialog.locator('form > p').inner_text()
     assert detail_id and description and dialog.locator('form > p').get_attribute('id')==detail_id
     assert page.locator('#'+detail_id).count()==1
     expect(dialog).to_have_accessible_description(description)
     initial=page.evaluate(ACTIVE);safe=dialog.locator('button[value=cancel]');assert safe.evaluate('e=>e===document.activeElement')
     traversed=[]
     for key in ('Tab','Tab','Shift+Tab','Shift+Tab','Tab'):
      page.keyboard.press(key);traversed.append(page.evaluate(ACTIVE))
     page.keyboard.press('Escape');dialog.wait_for(state='detached');submit.wait_for()
     page.wait_for_function("()=>!document.querySelector('#delete button[type=submit]').disabled")
     escape_focus=page.evaluate(ACTIVE);escape_rect=submit.evaluate(GEO)
     assert len(writes)==initial_writes and field.input_value()==PASSWORD
     assert req('/api/me')['user']['email']==email
     kbutton(submit);dialog.wait_for()
     second_id=dialog.get_attribute('aria-describedby')
     assert second_id and second_id!=detail_id and page.locator('#'+detail_id).count()==0 and page.locator('#'+second_id).count()==1
     expect(dialog).to_have_accessible_description(description)
     kbutton(safe);dialog.wait_for(state='detached')
     page.wait_for_function("()=>!document.querySelector('#delete button[type=submit]').disabled")
     cancel_focus=page.evaluate(ACTIVE);cancel_rect=submit.evaluate(GEO)
     assert len(writes)==initial_writes and req('/api/me')['user']['email']==email
     # Browser chrome can briefly receive Tab; no background document
     # control may receive DOM focus while the modal remains open.
     assert all(x['inDialog'] or x['tag']=='BODY' for x in traversed),(profile,traversed)
     for result in (escape_rect,cancel_rect):
      assert result['focused'] and result['visible'] and result['centerHit'] and result['full'] and result['outlineFull'],(profile,'cancel focus restoration',result)
     save({'profile':profile,'case':'destructive-confirm','safeDefault':initial['inDialog'],'keyboardTraversal':traversed,'backgroundDocumentFocusPrevented':all(x['inDialog'] or x['tag']=='BODY' for x in traversed),'browserChromeObserved':any(x['tag']=='BODY' for x in traversed),'escapeFocus':escape_focus,'cancelFocus':cancel_focus,'escapeRestored':escape_rect['focused'],'cancelRestored':cancel_rect['focused'],'escapeTarget':escape_rect,'cancelTarget':cancel_rect,'noMutation':True,'geometry':overflow()})
     # Guest poll native clipboard fallback: simulate ordinary clipboard permission
     # rejection, not an external access bypass. The content is synthetic URL.
     now=datetime.now(timezone.utc)+timedelta(days=7)
     slots=[(now+timedelta(days=i)).isoformat(timespec='seconds').replace('+00:00','Z') for i in range(3)]
     poll=req('/api/polls',{'title':'Synthetic copy and duplicate','timezone':'UTC','duration':30,'slots':slots},'POST')['poll']
     guest=browser.new_context(**cfg)
     g=guest.new_page();g.on('pageerror',lambda e:errors.append(str(e)))
     g.add_init_script("""Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:()=>Promise.reject(new DOMException('Clipboard denied','NotAllowedError'))}});""")
     r=g.goto(base+'/p/'+poll['id']+'?lang='+lang,wait_until='networkidle');assert r.ok
     g.locator('main h1').wait_for()
     copy=g.locator('#share')
     if not copy.is_visible():g.locator('#guest-share > summary').focus();g.keyboard.press('Enter')
     copy.wait_for();copy.focus();copy.press('Enter')
     dg=g.locator('dialog[open]');dg.wait_for();raw=dg.locator('input[readonly]')
     assert dg.get_attribute('aria-label')
     assert ('/p/'+poll['id']) in raw.input_value()
     selected=raw.evaluate('e=>e===document.activeElement&&e.selectionStart===0&&e.selectionEnd===e.value.length')
     g.keyboard.press('Escape');dg.wait_for(state='detached')
     restored=copy.evaluate(GEO)
     assert selected and restored['focused'] and restored['centerHit'],(profile,restored)
     save({'profile':profile,'case':'clipboard-fallback','valueCorrect':True,'selectedOnOpen':selected,'cancelTarget':restored,'geometry':g.evaluate('()=>[document.documentElement.clientWidth,document.documentElement.scrollWidth]')})
     guest.close()
     # Lifecycle data-form dialog contains true inputs and a preview. Cancellation
     # must preserve the organizer's actual record, and return focus.
     visit('/p/'+poll['id'])
     host=page.locator('[data-tab=host]');host.wait_for();kbutton(host)
     duplicate=page.locator('#lifecycle-duplicate');duplicate.wait_for()
     original=req('/api/polls/'+poll['id'])['poll'];total=len(req('/api/polls')['polls'])
     kbutton(duplicate);dialog=page.locator('dialog[open]');dialog.wait_for()
     assert dialog.get_attribute('aria-label') and dialog.locator('.lifecycle-preview li').count()==3
     page.keyboard.press('Escape');dialog.wait_for(state='detached')
     assert len(req('/api/polls')['polls'])==total and req('/api/polls/'+poll['id'])['poll']['id']==original['id']
     assert duplicate.evaluate(GEO)['focused'],(profile,'duplicate cancel focus')
     save({'profile':profile,'case':'duplicate-cancel','noMutation':True,'cancelTarget':duplicate.evaluate(GEO),'geometry':overflow()})
     # Actual route GET held; accessible DOM observation, not OS screen reader.
     held=[]
     def hold(route):held.append(route)
     page.route('**/api/availability',hold)
     r=page.goto(base+'/availability?lang='+lang,wait_until='domcontentloaded');assert r.ok
     page.locator('.pending-page').wait_for()
     for _ in range(60):
      if held:break
      page.wait_for_timeout(40)
     assert len(held)==1,(profile,'expected actual availability read')
     pending=page.evaluate("""()=>{const m=document.querySelector('main'),p=m.querySelector('.pending-page');return {busy:m.getAttribute('aria-busy'),loadingText:p?.textContent?.trim(),inside:m.contains(p)&&p?.getAttribute('role')==='status',outside:[...document.querySelectorAll('[role=status],[aria-live]')].filter(x=>!m.contains(x)&&/Loading page|正在加载页面/.test(x.textContent)).length};}""")
     assert pending['outside']==1 and not pending['inside'],(profile,pending)
     assert page.locator('#page-loading-status').evaluate("e=>e.getAttribute('role')==='status'&&e.getAttribute('aria-live')==='polite'&&!e.closest('[aria-busy=true]')")
     newer=[]
     def hold_new(route):newer.append(route)
     page.route('**/api/polls',hold_new)
     dash=page.locator('#workbench-links a[href="/dashboard"]')
     if not dash.is_visible():kbutton(page.locator('#workspace-menu'))
     kbutton(dash)
     for _ in range(60):
      if newer:break
      page.wait_for_timeout(40)
     assert len(newer)==1 and page.url.split('?')[0].endswith('/dashboard')
     response=held[0].fetch();held[0].fulfill(response=response)
     # A synchronized DOM turn after the real stale request completes.
     page.wait_for_timeout(120)
     status=page.locator('#page-loading-status')
     still=page.locator('main').get_attribute('aria-busy')=='true' and ('Loading page' if lang=='en' else '正在加载页面') in status.inner_text()
     assert still,(profile,'old availability response cleared newer dashboard loading state')
     response=newer[0].fetch();newer[0].fulfill(response=response)
     page.locator('main[aria-busy=false] h1').wait_for()
     assert status.inner_text()==''
     stale_check=True
     page.unroute('**/api/polls',hold_new)
     assert overflow()[1]<=w+1
     save({'profile':profile,'case':'route-pending-live-region','pending':pending,'structureRisk':pending['busy']=='true' and pending['inside'] and pending['outside']==0,'staleRouteDidNotClearNewStatus':stale_check,'finalBusy':page.locator('main').get_attribute('aria-busy')})
     page.unroute('**/api/availability',hold)
     assert not errors,(profile,errors)
     ctx.close()
   browser.close()
 finally:
  server.terminate();server.wait(timeout=8)
print(len(results),'actual focused component regression cases passed')
