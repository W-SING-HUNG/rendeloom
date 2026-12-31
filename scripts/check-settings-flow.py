"""Check actual weekly/exception drafts, appointment rules and session controls."""
from pathlib import Path
from tempfile import TemporaryDirectory
from datetime import datetime,timedelta,timezone
from secrets import token_hex
from playwright.sync_api import sync_playwright
import os,subprocess,socket,time,json,urllib.request,shutil
ROOT=Path(__file__).resolve().parents[1]
CHROME=os.environ.get('CHROME_BIN') or shutil.which('google-chrome') or shutil.which('chromium')
assert CHROME,'Select a Chromium executable via CHROME_BIN.'
VISIBLE='''e=>{const r=e.getBoundingClientRect(),hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);return r.top>=0&&r.bottom<=innerHeight&&r.left>=0&&r.right<=innerWidth&&(hit===e||e.contains(hit));}'''
GEOMETRY='''e=>{const r=e.getBoundingClientRect();return {top:Math.round(r.top),bottom:Math.round(r.bottom),scroll:scrollY,view:innerHeight,height:document.documentElement.scrollHeight};}'''
with TemporaryDirectory(prefix='rl-settings-') as tmp:
 with socket.socket() as s:s.bind(('127.0.0.1',0));port=s.getsockname()[1]
 base=f'http://127.0.0.1:{port}'
 srv=subprocess.Popen(['node','server/start.mjs'],cwd=ROOT,env={**os.environ,'HOST':'127.0.0.1','PORT':str(port),'DATABASE_PATH':str(Path(tmp)/'app.sqlite'),'PUBLIC_ORIGIN':base},stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
 try:
  for _ in range(100):
   try:
    if urllib.request.urlopen(base+'/healthz',timeout=.4).status==200:break
   except OSError:time.sleep(.08)
  else:raise RuntimeError('server unavailable')
  with sync_playwright() as p:
   browser=p.chromium.launch(executable_path=CHROME,headless=True)
   for lang in ('en','zh'):
    for w,h in ((320,720),(390,844),(834,1194),(1440,900)):
     touch=w<1200;tag=f'{lang}-{w}';
     if os.environ.get('RL_PROFILE') and tag not in os.environ['RL_PROFILE'].split(','):continue
     cfg={'viewport':{'width':w,'height':h},'device_scale_factor':1,'is_mobile':touch,'has_touch':touch,'locale':'en-US' if lang=='en' else 'zh-CN','timezone_id':'UTC','reduced_motion':'reduce'}
     owner=browser.new_context(**cfg);host=owner.new_page();host.set_default_timeout(12000);errs=[];host.on('pageerror',lambda e:errs.append(str(e)))
     def call(path,data=None,method='GET',ctx=owner):
      r=ctx.request.fetch(base+path,method=method,data=data,headers={'Origin':base,'X-RL-Language':lang,'Content-Type':'application/json'});assert r.ok,(tag,path,r.status);return r.json()
     def route(path,sel):
      r=host.goto(base+path+'?lang='+lang,wait_until='networkidle');assert r.ok
      try:host.locator(sel).wait_for()
      except Exception as error:raise AssertionError((tag,path,host.locator('main').inner_text()[:300],errs)) from error
      host.evaluate('()=>scrollTo(0,0)')
     def click(loc):
      loc.tap() if touch else loc.click()
     def no_overflow():
      assert host.evaluate('()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1'),(tag,'overflow')
      assert not errs,(tag,errs)
     pw='Isolated Scheduling Settings Example #71!'
     email=f'owner-{tag}-{token_hex(3)}@example.test'
     call('/api/auth/register',{'name':'Sample Organizer','email':email,'password':pw},'POST')
     original=call('/api/availability')['schedule'];today=datetime.now(timezone.utc).date()
     n=366 if w==320 else 12
     exceptions=[{'date':(today+timedelta(days=i+2)).isoformat(),'windows':[['11:00','12:00']] if i%4==0 else []} for i in range(n)]
     weekly=[[],[['09:00','12:00']],[['09:00','17:00']],[['09:00','17:00']],[['09:00','17:00']],[['09:00','17:00']],[]]
     call('/api/availability',{'timezone':'UTC','weekly':weekly,'exceptions':exceptions,'version':original['version']},'PUT')
     route('/availability','#schedule-form');form=host.locator('#schedule-form');save=form.locator('button[type=submit]');initial=save.evaluate(GEOMETRY)
     assert save.evaluate(VISIBLE),(tag,'save should be accessible without long list travel',initial)
     assert host.locator('[data-schedule-edit^="week:"]').count()==7 and host.locator('[data-week]').count()==0
     click(host.locator('[data-schedule-edit="week:1"]'));mon=host.locator('[data-week="1"]');mon.locator('.from').fill('08:00')
     # Switching day with an unfinished draft keeps both edits.
     click(host.locator('[data-schedule-edit="week:2"]'));host.locator('[data-week="2"] .to').fill('18:00')
     click(host.locator('[data-schedule-edit="week:1"]'));assert mon.locator('.from').input_value()=='08:00'
     mon.locator('.from').fill('25:00')
     click(host.locator('[data-schedule-view="exception"]'));assert host.locator('[data-schedule-edit^="exception:"]').count()==8
     add=host.locator('[data-add-exception]');assert add.is_enabled()==(n<366)
     # Every page exposes unique actual dates; inspect the entire legal list.
     seen=[]
     for page in range((n+7)//8):
      seen.extend(host.locator('[data-schedule-edit^="exception:"]').evaluate_all('xs=>xs.map(x=>Number(x.dataset.scheduleEdit.split(":")[1]))'))
      if page+1<(n+7)//8:click(host.locator('[data-exception-page="1"]'))
     assert seen==list(range(n)),(tag,'loss or duplication')
     last=exceptions[-1]['date']
     search=host.locator('#exception-search');search.fill(last)
     host.locator('[data-schedule-edit^="exception:"]').first.wait_for();assert host.locator('[data-schedule-edit^="exception:"]').count()==1
     click(host.locator('[data-schedule-edit^="exception:"]'));lastEditor=host.locator('[data-exception]');assert lastEditor.locator('.exception-date-field').input_value()==last
     click(lastEditor.locator('[data-add-window]'));lastEditor.locator('.from').first.fill('13:00');lastEditor.locator('.to').first.fill('14:00')
     if touch:
      host.set_viewport_size({'width':1180,'height':820});assert lastEditor.locator('.from').first.input_value()=='13:00'
      host.set_viewport_size({'width':w,'height':h})
     # Save validates the entire draft, opening a hidden bad day and showing the actual error.
     click(save);error=host.locator('[data-error]');error.wait_for()
     assert host.locator('[data-week="1"]').is_visible() and host.locator('[data-week="1"] .from').input_value()=='25:00'
     assert call('/api/availability')['schedule']['weekly']==weekly
     host.locator('[data-week="1"] .from').fill('08:00')
     with host.expect_response(lambda r:r.request.method=='PUT' and r.url.endswith('/api/availability')) as written:click(save)
     assert written.value.ok
     saved=call('/api/availability')['schedule']
     assert len(saved['exceptions'])==n and saved['weekly'][1][0][0]=='08:00' and saved['weekly'][2][0][1]=='18:00'
     expected=[{**x} for x in exceptions];expected[-1]={'date':last,'windows':[['13:00','14:00']]}
     if exceptions[-1]['windows']:expected[-1]['windows']=[['13:00','14:00'],[exceptions[-1]['windows'][0][0],exceptions[-1]['windows'][0][1]]];expected[-1]['windows'].sort()
     assert saved['exceptions']==expected,(tag,'saved exceptions differ')
     no_overflow()
     # New booking link keeps one set of controls; true hidden constraints open on error.
     route('/appointment-types','#new-type');click(host.locator('#new-type'));form=host.locator('#type-form');form.locator('[name=title]').fill('Sample conversation')
     disclosures=form.locator('details.booking-option-disclosure');assert disclosures.count()==2 and not disclosures.first.evaluate('e=>e.open') and not disclosures.last.evaluate('e=>e.open')
     click(disclosures.first.locator('summary'));form.locator('[name=location]').fill('Reading room');form.locator('[name=description]').fill('Bring a book');click(disclosures.first.locator('summary'))
     click(disclosures.last.locator('summary'));form.locator('[name=step]').fill('4');click(disclosures.last.locator('summary'));click(form.locator('button[type=submit]'))
     assert disclosures.last.evaluate('e=>e.open') and not form.locator('[name=step]').evaluate('e=>e.validity.valid')
     form.locator('[name=step]').fill('10');form.locator('[name=duration]').fill('40');form.locator('[name=bufferBefore]').fill('5');click(disclosures.last.locator('summary'))
     with host.expect_response(lambda r:r.request.method=='POST' and r.url.endswith('/api/appointment-types')) as created:click(form.locator('button[type=submit]'))
     assert created.value.ok
     record=created.value.json()['type'];assert all(record[k]==v for k,v in {'location':'Reading room','description':'Bring a book','step':10,'duration':40,'bufferBefore':5}.items())
     def focused(selector):
      host.wait_for_function("(s)=>document.activeElement?.matches(s)",arg=selector)
     def verify_editor(new,edit,close,formsel):
      fresh=host.locator(new); editbtn=host.locator(edit).first
      click(editbtn);f=host.locator(formsel);field=f.locator('[name=title]')
      assert not fresh.is_visible() and host.locator('.work-card').count()==0
      original=field.input_value();click(host.locator(close));focused(edit)
      click(editbtn);field.fill(original+" changed");click(host.locator(close))
      dialog=host.locator('dialog[open]');dialog.wait_for();host.keyboard.press('Escape')
      assert field.input_value()==original+" changed"
      click(host.locator(close));dialog.locator('button[value=ok]').click();focused(edit)
      assert host.locator('article h2').first.inner_text()==original
     host.locator('[data-copy-type]').first.wait_for();focused('[data-copy-type]')
     verify_editor('#new-type','[data-edit-type]','#close-type','#type-form')
     route('/busy','#new-busy')
     assert host.locator('main button.btn.primary').count()==1 and host.locator('[data-busy-filter]').count()==0
     click(host.locator('#new-busy'));f=host.locator('#busy-form')
     f.locator('[name=title]').fill('Library visit')
     future=(today+timedelta(days=10)).isoformat()
     for key,value in {'startDate':future,'endDate':future,'startTime':'13:00','endTime':'14:00'}.items():f.locator('[name='+key+']').fill(value)
     with host.expect_response(lambda r:r.request.method=='POST' and r.url.endswith('/api/busy-blocks')) as added:click(f.locator('[type=submit]'))
     assert added.value.ok; focused('[data-edit-busy]')
     verify_editor('#new-busy','[data-edit-busy]','#close-busy','#busy-form')
     click(host.locator('[data-busy-filter="past"]'));focused('[data-busy-filter="past"]')
     assert host.locator('.list-blank').is_visible()
     click(host.locator('[data-busy-filter="all"]'));assert host.locator('[data-edit-busy]').count()==1
     no_overflow()
     # Bulk session action is reachable before scrolling unrelated session rows.
     if w==320:
      extra=browser.new_context()
      for _ in range(4):call('/api/auth/login',{'email':email,'password':pw},'POST',extra)
      route('/account','#account-sessions-section');host.locator('.session-row').first.wait_for()
      assert host.locator('.session-row').count()==5
      jump=host.locator('a[href="#account-sessions-section"]');click(jump);host.wait_for_timeout(80)
      bulk=host.locator('.session-other summary');assert bulk.evaluate(VISIBLE),(tag,'bulk revoke not visible after section jump',bulk.evaluate(GEOMETRY))
      click(bulk);bulkform=host.locator('#revoke-others');bulkform.locator('[name=password]').fill(pw)
      click(bulkform.locator('button[type=submit]'));dialog=host.locator('dialog[open]');dialog.wait_for();host.keyboard.press('Escape');dialog.wait_for(state='detached')
      assert len(call('/api/account/sessions')['sessions'])==5
      click(bulkform.locator('button[type=submit]'));dialog=host.locator('dialog[open]');dialog.locator('button[value=ok]').click()
      host.locator('.session-other').wait_for(state='detached');assert len(call('/api/account/sessions')['sessions'])==1
      assert extra.request.get(base+'/api/me').json()['user'] is None
      extra.close()
     print(tag,'settings tasks PASS',json.dumps({'exceptionCount':n,'save':initial}),flush=True)
     owner.close()
   browser.close()
 finally:srv.terminate();srv.wait(timeout=8)
