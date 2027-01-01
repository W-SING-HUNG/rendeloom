"""Exercise real appointment success and recovery independently of animation.

The two supplied conditions are reduced motion and an unavailable local
Motion Mini asset. Every delayed or interrupted response has actually reached
and committed in an isolated local SQLite application before recovery.
"""
import asyncio, os, shutil, socket, subprocess, tempfile, time, urllib.request
from pathlib import Path
from secrets import token_hex
from playwright.async_api import async_playwright, expect

ROOT=Path(__file__).resolve().parents[1]
CHROME=os.environ.get('CHROME_BIN') or shutil.which('google-chrome') or shutil.which('chromium')
if not CHROME:raise SystemExit('Set CHROME_BIN to an installed Chrome/Chromium.')
HIT='''()=>{const e=document.activeElement,r=e?.getBoundingClientRect();if(!r||r.width<=0||r.height<=0)return false;const x=r.x+r.width/2,y=r.y+r.height/2,hit=document.elementFromPoint(x,y);return x>=0&&y>=0&&x<innerWidth&&y<innerHeight&&(hit===e||e.contains(hit));}'''

async def run(base):
 async with async_playwright() as p:
  browser=await p.chromium.launch(executable_path=CHROME,headless=True)
  try:
   for lang in ('en','zh'):
    for mode,width,height in (('reduced',320,844),('offline-library',834,1194)):
     # Use a separate HTTP cookie jar for synthetic organizer data and
     # independent browser cookies for a genuinely unregistered invitee.
     owner=await p.request.new_context(extra_http_headers={'Origin':base,'Content-Type':'application/json','X-RL-Language':lang})
     async def req(path,data=None,method='GET'):
      r=await owner.fetch(base+path,method=method,data=data);assert r.ok,(lang,mode,path,r.status);return await r.json()
     await req('/api/auth/register',{'email':f'feedback-{lang}-{mode}-{token_hex(3)}@example.test','name':'Synthetic organizer','password':'Booking Feedback 3961 Test!'},'POST')
     await req('/api/availability',{'timezone':'UTC','weekly':[[['00:00','24:00']]]*7,'exceptions':[],'version':0},'PUT')
     ctx=await browser.new_context(locale='en-US' if lang=='en' else 'zh-CN',viewport={'width':width,'height':height},device_scale_factor=1,
       timezone_id='Asia/Shanghai',has_touch=True,is_mobile=True,reduced_motion='reduce' if mode=='reduced' else 'no-preference')
     page=await ctx.new_page();page_errors=[];vendor=[]
     page.on('pageerror',lambda e:page_errors.append(str(e)))
     await page.add_init_script("window.feedbackPolicyErrors=[];document.addEventListener('securitypolicyviolation',e=>window.feedbackPolicyErrors.push(e.violatedDirective));")
     if mode=='offline-library':
      async def block_library(route):vendor.append(route.request.url);await route.abort('failed')
      await page.route('**/vendor/motion-mini-15.0.3.js',block_library)
     else:page.on('request',lambda r:vendor.append(r.url) if r.url.endswith('/vendor/motion-mini-15.0.3.js') else None)
     async def count_bookings():return len((await req('/api/bookings'))['bookings'])
     # Preserve both ordinary and uncertain-write recovery scenarios. The
     # third booking checks a read-only lookup after an actual lost commit.
     for i,lost in enumerate((False,True,"receipt")):
      title=f'Synthetic appointment {i+1}'
      kind=(await req('/api/appointment-types',{'title':title,'description':'Synthetic booking feedback','duration':30,'step':15,'bufferBefore':0,'bufferAfter':0,'minNotice':0,'horizonDays':14,'dailyLimit':0,'active':True},'POST'))['type']['id']
      localpath=base+'/book/'+kind+'?lang='+lang
      res=await page.goto(localpath,wait_until='domcontentloaded');assert res and res.ok
      target=page.locator('.booking-days [data-day]').nth(i+1);await target.wait_for();await target.tap()
      slot=page.locator('[data-time]').first;await slot.wait_for();await slot.tap()
      form=page.locator('#guest-booking');await form.wait_for();name=form.locator('input[name=name]');contact=form.locator('input[name=contact]');note=form.locator('textarea[name=note]')
      await name.fill('Synthetic guest');await contact.fill('feedback-guest@example.test');await note.fill('Synthetic details')
      status=page.locator('#guest-booking + [data-form-status]');await status.wait_for(state='attached')
      assert await status.get_attribute('role')=='status' and await status.get_attribute('aria-live')=='polite' and await status.get_attribute('aria-atomic')=='true'
      assert await status.evaluate('(e)=>!e.closest("form") && !e.closest("[aria-busy=true]")') and not (await status.text_content()).strip(),(lang,mode,'accessible status must already exist outside the busy form')
      saving='Saving…' if lang=='en' else '正在保存…'
      first_key=None;posts=0;committed=asyncio.Event();release=asyncio.Event()
      async def controlled(route):
       nonlocal first_key,posts
       if route.request.method!='POST':return await route.continue_()
       posts+=1;d=route.request.post_data_json;key=d['key']
       if posts==1:first_key=key
       else:assert key==first_key,'Retry changed idempotency key'
       assert d['name']=='Synthetic guest' and d['contact']=='feedback-guest@example.test' and d['note']=='Synthetic details'
       result=await route.fetch();assert result.status in (200,201),(lang,mode,lost,result.status)
       if posts==1:
        committed.set();await release.wait()
        if lost:return await route.abort('failed')
       await route.fulfill(response=result)
      pattern='**/api/book/'+kind;await page.route(pattern,controlled)
      button=form.locator('button[type=submit]');await button.tap();await asyncio.wait_for(committed.wait(),10)
      assert await form.get_attribute('aria-busy')=='true' and await button.is_disabled()
      assert await button.inner_text()==saving and await status.text_content()==saving,(lang,mode,'visible and polite status disagree')
      assert await status.evaluate('(e)=>!e.closest("[aria-busy=true]")'),(lang,mode,'waiting announcement suppressed by busy subtree')
      assert posts==1 and await count_bookings()==i+1,(lang,mode,'duplicate booking before release')
      # The status and disabled controls must persist while the real response is held.
      await asyncio.sleep(.6);assert await form.get_attribute('aria-busy')=='true' and await button.is_disabled() and await status.text_content()==saving
      release.set()
      if lost:
       alert=page.locator('#guest-booking [role=alert]');await alert.wait_for(state='visible',timeout=10000)
       text=await alert.inner_text();assert ('Retry with the original details' in text if lang=='en' else '使用原资料重试' in text),(lang,mode,text)
       assert await alert.get_attribute('role')=='alert' and await alert.evaluate('(e)=>e===document.activeElement')
       await page.wait_for_function(HIT,timeout=1500)
       reopened=page.locator('#guest-booking');assert await reopened.get_attribute('aria-busy')!='true'
       status=page.locator('#guest-booking + [data-form-status]');await status.wait_for(state='attached');assert not (await status.text_content()).strip() and await status.get_attribute('role')=='status',(lang,mode,'stale saving announcement after error')
       assert await reopened.locator('input[name=name]').input_value()=='Synthetic guest' and await reopened.locator('input[name=contact]').input_value()=='feedback-guest@example.test' and await reopened.locator('textarea[name=note]').input_value()=='Synthetic details'
       retry=reopened.locator('button[type=submit]');assert await retry.is_enabled()
       assert ('Check previous booking' in await retry.inner_text() if lang=='en' else '确认原预约结果' in await retry.inner_text())
       assert await count_bookings()==i+1 and posts==1
       if lost=="receipt":
        # Check the original receipt without any new write. Interrupt the
        # actual private lookup, then retry directly from the same page.
        lookup=page.locator('#check-receipt');await expect(lookup).to_be_visible()
        network='Unable to connect. Check your connection and try again.' if lang=='en' else '网络连接失败，请检查后再试。'
        queries=[]
        async def interrupted_lookup(route):
         assert route.request.method=='POST';queries.append(route.request.url);await route.abort('failed')
        await page.route('**/api/book/'+kind+'/receipt',interrupted_lookup,times=1)
        await lookup.tap();await expect(page.locator('#receipt-status')).to_have_text(network)
        await expect(lookup).to_be_enabled()
        assert len(queries)==1 and posts==1 and await count_bookings()==i+1
        with_lookup=page.expect_response(lambda r:r.url.endswith('/receipt') and r.request.method=='POST' and r.ok)
        async with with_lookup:await lookup.tap()
       else:await retry.tap()
      await page.wait_for_url('**/booking/**',timeout=15000);await page.locator('main[aria-busy=false] h1').wait_for()
      receipt=page.locator('.booking-receipt .receipt-panel');assert await receipt.get_by_text('Booking confirmed' if lang=='en' else '预约已确认',exact=True).is_visible()
      assert await receipt.get_by_role('heading',name=title,exact=True).is_visible()
      assert not await page.locator('#guest-booking + [data-form-status]').count(),(lang,mode,'old saving status carried onto receipt')
      assert await count_bookings()==i+1 and posts==(2 if lost is True else 1),(lang,mode,lost,posts)
      # After actual document navigation, success is meaningful text in the
      # receipt, not merely an animation. Keyboard skip must still reach main.
      await page.keyboard.press('Tab')
      skip=page.locator('a.skip')
      assert await skip.evaluate('(e)=>e===document.activeElement'),(lang,mode,'keyboard entry to receipt')
      await page.keyboard.press('Enter')
      assert await page.evaluate('()=>document.activeElement===document.querySelector("main")'),(lang,mode,'receipt keyboard focus')
      assert not page_errors and not await page.evaluate('window.feedbackPolicyErrors'),(lang,mode,page_errors)
      if lost=="receipt":
       # The authorized calendar and private receipt detail are also reads.
       # An interrupted request must not suggest that the user saved a change.
       downloads=[];page.on('download',lambda file:downloads.append(file))
       await page.route('**/api/bookings/*/calendar.ics',lambda route:route.abort('failed'),times=1)
       await page.locator('#download-booking').tap()
       await expect(page.locator('#toast')).to_have_text(network)
       await expect(page.locator('#download-booking')).not_to_have_attribute('aria-busy','true')
       assert not downloads
       async with page.expect_download() as file:await page.locator('#download-booking').tap()
       document=await file.value;assert document.suggested_filename=='rendeloom.ics'
       assert b'BEGIN:VCALENDAR' in (await document.path()).read_bytes() and len(downloads)==1
       await page.route('**/api/bookings/*/access',lambda route:route.abort('failed'),times=1)
       await page.reload(wait_until='networkidle')
       await expect(page.locator('#again')).to_be_visible()
       await expect(page.locator('main .panel > p').last).to_have_text(network)
       assert not await receipt.count()
       await page.locator('#again').tap();await expect(receipt).to_be_visible()
       assert await count_bookings()==i+1 and posts==1 and len(downloads)==1
       assert not page_errors and not await page.evaluate('window.feedbackPolicyErrors'),(lang,mode,page_errors)
      await page.unroute(pattern,controlled)
      print(f'{lang}/{mode}/{"read-recovery" if lost=="receipt" else "recovery" if lost else "delayed-success"}: saving status, real persisted receipt, accessible action and exactly one booking passed.',flush=True)
     assert bool(vendor)==(mode=='offline-library'),(lang,mode,'expected local library request policy',len(vendor))
     await ctx.close();await owner.dispose()
  finally:await browser.close()

with tempfile.TemporaryDirectory(prefix='rendeloom-feedback-') as temp:
 with socket.socket() as s:s.bind(('127.0.0.1',0));port=s.getsockname()[1]
 base=f'http://127.0.0.1:{port}'
 server=subprocess.Popen(['node','server/start.mjs'],cwd=ROOT,env={**os.environ,'HOST':'127.0.0.1','PORT':str(port),'DATABASE_PATH':str(Path(temp)/'local.sqlite'),'PUBLIC_ORIGIN':base},stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
 try:
  for _ in range(100):
   try:
    if urllib.request.urlopen(base+'/healthz',timeout=.5).status==200:break
   except OSError:time.sleep(.1)
  else:raise RuntimeError('Local server not ready')
  asyncio.run(run(base))
 finally:
  server.terminate()
  try:server.wait(timeout=6)
  except subprocess.TimeoutExpired:server.kill();server.wait()
