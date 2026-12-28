"""Exercise >12 real hourly starts, exact page restoration and a real reschedule.

All writes use an ephemeral local SQLite database. Native select changes act
on the browser's genuine control; this is not a physical-phone picker test.
"""
from pathlib import Path
from tempfile import TemporaryDirectory
from datetime import datetime, timedelta, timezone
from secrets import token_hex
from urllib.parse import urlsplit, parse_qs
from playwright.sync_api import sync_playwright
from booking_picker_test import inventory, show_start, api_starts
import os, socket, subprocess, time, urllib.request, shutil

ROOT=Path(__file__).resolve().parents[1]
CHROME=os.environ.get('CHROME_BIN') or shutil.which('chromium') or shutil.which('google-chrome')
assert CHROME, 'Select Chromium using CHROME_BIN.'
# Adjacent rules legally restart the 5-minute step; continuous real
# availability still lets the short intervals contribute genuine starts.
WINDOWS=[['00:00','00:01'],['00:01','00:02'],['00:02','00:03'],['00:03','00:04'],
         ['00:04','00:05'],['00:05','00:06'],['00:06','00:07'],['00:07','24:00']]
INIT="""() => {
 window.pickerAnimationCalls=[];window.pickerPolicyErrors=[];
 document.addEventListener('securitypolicyviolation', e => window.pickerPolicyErrors.push(e.violatedDirective));
 const actual=Element.prototype.animate;
 Element.prototype.animate=function(frames,timing){
   if(this.matches('.time-picker-date,.time-picker-count,.time-picker-page-count')){
     window.pickerAnimationCalls.push({native:Array.isArray(frames),offsets:Array.isArray(frames)?null:frames.offset||null});
   }
   return actual.call(this,frames,timing);
 };
}"""
with TemporaryDirectory(prefix='rl-picker-extreme-') as tmp:
 with socket.socket() as sock:
  sock.bind(('127.0.0.1',0));port=sock.getsockname()[1]
 base=f'http://127.0.0.1:{port}'
 proc=subprocess.Popen(['node','server/start.mjs'],cwd=ROOT,env={**os.environ,'HOST':'127.0.0.1','PORT':str(port),'DATABASE_PATH':str(Path(tmp)/'local.sqlite'),'PUBLIC_ORIGIN':base},stdout=subprocess.DEVNULL)
 try:
  for _ in range(120):
   try:
    if urllib.request.urlopen(base+'/healthz',timeout=.5).status==200:break
   except OSError:time.sleep(.08)
  else:raise RuntimeError('Local server unavailable.')
  with sync_playwright() as p:
   browser=p.chromium.launch(executable_path=CHROME,headless=True)
   for lang,width,height,mode in [('en',320,720,'normal'),('zh',390,844,'reduced')]:
    settings={'viewport':{'width':width,'height':height},'is_mobile':True,'has_touch':True,'device_scale_factor':1,
              'locale':'en-US' if lang=='en' else 'zh-CN','timezone_id':'UTC',
              'reduced_motion':'reduce' if mode=='reduced' else 'no-preference'}
    owner=browser.new_context(**settings);guest=browser.new_context(**settings)
    page=guest.new_page();page.set_default_timeout(16000);page.add_init_script('('+INIT+')()')
    errors=[];requests=[];page.on('pageerror',lambda error:errors.append(str(error)))
    page.on('request',lambda request:requests.append(request.url))
    headers={'Origin':base,'Content-Type':'application/json','X-RL-Language':lang}
    def call(ctx,path,method='GET',data=None):
     answer=ctx.request.fetch(base+path,method=method,data=data,headers=headers)
     assert answer.ok,(path,answer.status,answer.text()[:300]);return answer.json()
    call(owner,'/api/auth/register','POST',{'name':'Local host','email':f'picker-{lang}-{token_hex(4)}@example.invalid','password':'Time-Picker-Extreme-2027'})
    schedule=call(owner,'/api/availability')['schedule']
    call(owner,'/api/availability','PUT',{**schedule,'timezone':'UTC','weekly':[WINDOWS]*7,'exceptions':[]})
    booking_type=call(owner,'/api/appointment-types','POST',{'title':'Time appointment','description':'A local appointment','location':'Room','duration':5,'step':5,'bufferBefore':0,'bufferAfter':0,'minNotice':0,'horizonDays':14,'dailyLimit':0,'active':True})['type']['id']
    date=(datetime.now(timezone.utc)+timedelta(days=2)).date().isoformat()
    expected=api_starts(guest,base,booking_type,date);assert len(expected)==294,len(expected)
    page.goto(base+'/book/'+booking_type+'?lang='+lang)
    # Hold the genuine week request. Every old selection and hidden form
    # control must be disabled while waiting, not silently overwritten later.
    first=page.locator('[data-day]').first;first.wait_for();old_first=first.get_attribute('data-day')
    held=[];week_url='**/api/book/'+booking_type+'?from=*&days=7'
    def delay_week(route):held.append(route)
    page.route(week_url,delay_week)
    page.locator('#week-next').tap();page.locator('#booking-week-status').wait_for(state='visible')
    for _ in range(100):
     if held:break
     page.wait_for_timeout(20)
    assert len(held)==1
    assert page.locator('.booking-layout button,.booking-layout select,.booking-layout input,.booking-layout textarea').evaluate_all('els=>els.length>0&&els.every(e=>e.disabled)')
    assert page.locator('.booking-days').get_attribute('aria-busy')=='true'
    held[0].continue_();page.unroute(week_url,delay_week)
    page.wait_for_function('(old)=>document.querySelector("[data-day]")?.dataset.day!==old',arg=old_first)
    assert not page.locator('#booking-week-status').is_visible() and page.locator('[data-day]').first.is_enabled()
    page.locator('#week-prev').tap();page.wait_for_function('(old)=>document.querySelector("[data-day]")?.dataset.day===old',arg=old_first)
    page.locator(f'[data-day="{date}"]').tap()
    selector=page.locator('#times-hour');selector.wait_for(state='visible')
    if mode=='normal':
     page.wait_for_function("()=>typeof window.Motion?.animateSequence==='function'")
     keys=selector.locator('option').evaluate_all('es=>es.map(e=>e.value)');assert len(keys)==24
     selector.focus();page.evaluate('()=>{window.pickerAnimationCalls=[]}')
     selector.select_option(keys[1]);assert selector.evaluate('e=>e===document.activeElement')
     page.wait_for_function('()=>window.pickerAnimationCalls.some(x=>!x.native&&x.offsets)')
     page.emulate_media(reduced_motion='reduce');page.wait_for_timeout(100)
     assert page.locator('.time-picker-context > *').evaluate_all("es=>es.flatMap(e=>e.getAnimations()).filter(a=>a.playState==='running'||a.playState==='pending').length")==0
     page.emulate_media(reduced_motion='no-preference')
    mapping=inventory(page,expected);assert len(mapping)==294
    dense=[start for start in expected if mapping[start]['page']>0];assert len(dense)>=2
    initial=dense[0];replacement=dense[-1];assert initial!=replacement
    visible=show_start(page,mapping,initial);assert visible.is_visible()
    visible.tap();form=page.locator('#guest-booking');form.wait_for(state='visible')
    name=form.locator('input[name=name]');assert name.evaluate('e=>e===document.activeElement')
    name.fill('Local guest');form.locator('input[name=contact]').fill('guest@example.invalid');form.locator('textarea[name=note]').fill('Retain my draft')
    page.locator('#change-booking-time').focus();page.locator('#change-booking-time').press('Enter')
    restored=page.locator(f'#times button[data-time="{initial}"]');restored.wait_for(state='visible')
    assert restored.get_attribute('aria-pressed')=='true' and restored.evaluate('e=>e===document.activeElement')
    assert page.locator('#times .time-picker-pages').is_visible()
    restored.tap();assert name.input_value()=='Local guest' and form.locator('textarea[name=note]').input_value()=='Retain my draft'
    # Another genuine guest occupies one chosen time before this submit. A
    # known conflict must refresh the current day and expose the time heading
    # with the draft intact, instead of leaving focus on a removed form.
    page.locator('#change-booking-time').tap()
    stale=expected[-1];show_start(page,mapping,stale).tap();form.wait_for(state='visible')
    other=browser.new_context(**settings)
    call(other,'/api/book/'+booking_type,'POST',{'start':stale,'name':'Competing guest','contact':'other@example.invalid','note':'','key':token_hex(32)})
    with page.expect_response(lambda r:r.request.method=='POST' and r.url.endswith('/api/book/'+booking_type)) as rejected:
     form.locator('button[type=submit]').tap()
    assert rejected.value.status==409 and rejected.value.json()['code']=='slot_unavailable'
    heading=page.locator('#booking-time-title');heading.wait_for(state='visible')
    assert heading.evaluate('e=>e===document.activeElement') and not form.is_visible()
    assert stale not in api_starts(guest,base,booking_type,date)
    show_start(page,mapping,initial).tap();form.wait_for(state='visible')
    assert name.input_value()=='Local guest' and form.locator('input[name=contact]').input_value()=='guest@example.invalid' and form.locator('textarea[name=note]').input_value()=='Retain my draft'
    other.close()
    with page.expect_response(lambda r:r.request.method=='POST' and r.url.endswith('/api/book/'+booking_type)) as outcome:
     form.locator('button[type=submit]').tap()
    assert outcome.value.ok, outcome.value.status
    page.locator('#download-booking').wait_for(state='visible')
    receipt=urlsplit(page.url);saved_id=receipt.path.rsplit('/',1)[-1]
    saved=call(owner,'/api/bookings/'+saved_id)['booking'];assert saved['start']==initial
    key=parse_qs(receipt.fragment)['key'][0]
    assert initial not in api_starts(guest,base,booking_type,date)
    page.locator('#reschedule-booking').tap();page.locator(f'[data-move-day="{date}"]').tap()
    # Interrupt one real options refresh. The newly drawn picker must not
    # retain the previous request's disabled state, and retry stays available.
    move_selector=page.locator('#move-times-hour');move_selector.wait_for(state='visible')
    fail_url='**/api/bookings/'+saved['id']+'/options'
    def fail_options(route):route.abort()
    page.route(fail_url,fail_options);page.locator('#reload-move').tap()
    page.locator('#move-panel .form-error').wait_for(state='visible');page.unroute(fail_url,fail_options)
    assert move_selector.is_enabled() and page.locator('#move-times [data-move-slot]').first.is_enabled()
    assert page.locator('#reload-move').is_enabled() and page.locator('#reload-move').evaluate('e=>e===document.activeElement')
    options=call(guest,'/api/bookings/'+saved['id']+'/options','POST',{'key':key,'from':date,'days':1})
    movable=sorted(s['start'] for s in options['slots'] if s['date']==date and s['start']!=initial)
    move_mapping=inventory(page,movable,'data-move-slot');assert replacement in movable
    row=show_start(page,move_mapping,replacement,'data-move-slot');row.tap()
    confirm=page.locator('#confirm-move');confirm.wait_for(state='visible')
    assert call(owner,'/api/bookings/'+saved['id'])['booking']['start']==initial
    if page.locator('#change-move-time').is_visible():
     page.locator('#change-move-time').tap()
     restored_move=page.locator(f'[data-move-slot="{replacement}"]');restored_move.wait_for(state='visible')
     assert restored_move.get_attribute('aria-pressed')=='true' and restored_move.evaluate('e=>e===document.activeElement')
     restored_move.tap();confirm.wait_for(state='visible')
    confirm.tap();dialog=page.get_by_role('dialog');dialog.wait_for(state='visible')
    label='确认改期' if lang=='zh' else 'Confirm reschedule'
    with page.expect_response(lambda r:r.request.method=='POST' and r.url.endswith('/api/bookings/'+saved['id']+'/reschedule')) as moved:
     dialog.get_by_role('button',name=label,exact=True).tap()
    assert moved.value.ok,moved.value.status
    final=call(owner,'/api/bookings/'+saved['id'])['booking']
    assert final['id']==saved['id'] and final['start']==replacement and final['sequence']==1
    available=api_starts(guest,base,booking_type,date);assert initial in available and replacement not in available
    assert not errors and not page.evaluate('()=>window.pickerPolicyErrors')
    assert all(url.startswith(base) for url in requests)
    if mode=='reduced':assert not any(url.endswith('/vendor/motion-mini-15.0.3.js') for url in requests)
    print(lang,width,mode,'294 real choices, pagination, delayed week, stale-slot focus, interrupted move recovery, real booking/reschedule: OK',flush=True)
    guest.close();owner.close()
   browser.close()
 finally:
  proc.terminate()
  try:proc.wait(timeout=5)
  except subprocess.TimeoutExpired:proc.kill();proc.wait()
