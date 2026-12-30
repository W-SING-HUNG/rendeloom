"""Exercise core mobile tasks on real Chromium using an ephemeral local SQLite database.

Set CHROME_BIN to an installed Chromium executable, or use Chrome/Chromium on PATH.
Geometry records are measured task waypoints, not a fixed number-of-screens guarantee.
"""
from pathlib import Path
from tempfile import TemporaryDirectory
from datetime import datetime,timedelta,timezone
from secrets import token_hex
from playwright.sync_api import sync_playwright
from booking_picker_test import api_starts, inventory, show_start
import os,subprocess,socket,time,json,urllib.request,shutil
ROOT=Path(__file__).resolve().parents[1]
CHROME=os.environ.get('CHROME_BIN') or shutil.which('google-chrome') or shutil.which('chromium')
assert CHROME,'Select a Chromium executable via CHROME_BIN.'
results=[]
def iso(dt):return dt.isoformat(timespec='seconds').replace('+00:00','Z')
VISIBLE='''e=>{const r=e.getBoundingClientRect(), hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2); return r.top>=0&&r.bottom<=innerHeight&&r.left>=0&&r.right<=innerWidth&&(hit===e||e.contains(hit));}'''
with TemporaryDirectory(prefix='rl15-poll-team-') as tmp:
 with socket.socket() as s:s.bind(('127.0.0.1',0));port=s.getsockname()[1]
 base=f'http://127.0.0.1:{port}'
 srv=subprocess.Popen(['node','server/start.mjs'],cwd=ROOT,env={**os.environ,'HOST':'127.0.0.1','PORT':str(port),'DATABASE_PATH':str(Path(tmp)/'app.sqlite'),'PUBLIC_ORIGIN':base},stdout=subprocess.DEVNULL)
 try:
  for _ in range(100):
   try:
    if urllib.request.urlopen(base+'/healthz',timeout=.4).status==200:break
   except OSError:time.sleep(.08)
  else:raise RuntimeError('server unavailable')
  with sync_playwright() as p:
   browser=p.chromium.launch(executable_path=CHROME,headless=True)
   for lang in ('en','zh'):
    for w,h in ((320,720),(390,844)):
     touch=w<1440;tag=f'{lang}-{w}';cfg={'viewport':{'width':w,'height':h},'device_scale_factor':1,'is_mobile':touch,'has_touch':touch,'locale':'en-US' if lang=='en' else 'zh-CN','timezone_id':'Asia/Shanghai','reduced_motion':'no-preference'}
     owner=browser.new_context(**cfg);host=owner.new_page();guest=browser.new_context(**cfg);g=guest.new_page();errs=[];rows={}
     guest.grant_permissions(['clipboard-read','clipboard-write'],origin=base)
     for q in (host,g):q.set_default_timeout(14000);q.on('pageerror',lambda e:errs.append(str(e)))
     def call(ctx,path,data=None,method='GET'):
      r=ctx.request.fetch(base+path,method=method,data=data,headers={'Origin':base,'X-RL-Language':lang,'Content-Type':'application/json'});assert r.ok,(tag,path,r.status);return r.json()
     def route(q,path,sel='main h1'):
      res=q.goto(base+path+('?lang='+lang),wait_until='networkidle');assert res.ok;q.locator(sel).wait_for();q.evaluate('()=>window.scrollTo(0,0)')
     def click(loc):
      loc.tap() if touch else loc.click()
     def snap(q,name):
      assert q.evaluate('()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1'),(tag,name,'overflow')
      assert not errs,(tag,name,errs)
     def geom(loc):
      return loc.evaluate('''e=>{const r=e.getBoundingClientRect();return {top:Math.round(r.top+scrollY),bottom:Math.round(r.bottom+scrollY),scroll:Math.round(scrollY),height:innerHeight,screenDepth:Math.round(Math.max(0,r.bottom+scrollY-innerHeight)/innerHeight*100)/100};}''')
     def focus_inside(q,loc):
      q.wait_for_function('(sel)=>document.activeElement===document.querySelector(sel)',arg=loc,timeout=2000)
      assert q.locator(loc).evaluate(VISIBLE),(tag,loc,'not actually visible')
     pw='Isolated Mobile Interaction Example #37!'
     call(owner,'/api/auth/register',{'name':'Sample Organizer','email':f'owner-{tag}-{token_hex(3)}@example.test','password':pw},'POST')
     route(host,'/');assert host.locator('#hero-start').evaluate(VISIBLE)
     rows['home-primary-action']=geom(host.locator('#hero-start'))
     # Both actual creation paths. Optional native disclosure must not duplicate, omit or reset data.
     for kind,path,formsel in [('poll','/new','#create'),('series','/series/new','#series-create')]:
      route(host,path);form=host.locator(formsel);d=form.locator('.compose-extra');assert d.evaluate('e=>e.open') != touch
      assert form.locator('input[name=location]').count()==1 and form.locator('textarea[name=description]').count()==1
      rows[kind+'-create-default']={'first':geom(form.locator('input[type=date]').first),'submit':geom(form.locator('button[type=submit]'))}
      snap(host,kind+'-create-compact')
      title=f'Mobile sample {kind}';form.locator('input[name=title]').fill(title)
      if touch:
       click(d.locator('summary'));assert d.evaluate('e=>e.open')
       assert geom(form.locator('input[type=date]').first)['top']>rows[kind+'-create-default']['first']['top'],(tag,kind,'disclosure does not shorten required path')
      form.locator('input[name=location]').fill('Reading room')
      form.locator('textarea[name=description]').fill('Bring a book to share.')
      dates=form.locator('input[type=date]').evaluate_all('xs=>xs.map(x=>x.value)')
      if touch:
       click(d.locator('summary'));assert not d.evaluate('e=>e.open')
       host.set_viewport_size({'width':1180,'height':820});host.wait_for_function('()=>document.querySelector(".compose-extra").open')
       assert form.locator('input[name=location]').input_value()=='Reading room'
       host.set_viewport_size({'width':w,'height':h});host.wait_for_function('()=>!document.querySelector(".compose-extra").open')
       assert form.locator('textarea[name=description]').input_value()=='Bring a book to share.'
      assert dates==form.locator('input[type=date]').evaluate_all('xs=>xs.map(x=>x.value)')
      with host.expect_response(lambda res:res.request.method=='POST' and res.url.endswith('/api/polls' if kind=='poll' else '/api/series')) as resp:
       click(form.locator('button[type=submit]'))
      assert resp.value.ok,(tag,kind,'create',resp.value.status)
      event=resp.value.json();event_id=event['poll']['id'] if kind=='poll' else event['id']
      cached=call(owner,('/api/polls/' if kind=='poll' else '/api/series/')+event_id)[kind]
      assert cached['title']==title and cached['location']=='Reading room' and cached['description']=='Bring a book to share.',(tag,kind)
     now=datetime.now(timezone.utc)+timedelta(days=6)
     def starts(n,offset=0):return [iso(now+timedelta(days=offset+i)) for i in range(n)]
     for kind,nmax in [('polls',32),('series',18)]:
      for n in ((6,nmax) if touch else (6,)):
       data={'title':('Reading meeting' if lang=='en' else '读书小聚') if kind=='polls' else ('Reading series' if lang=='en' else '读书系列'),'timezone':'UTC','duration':30,'slots':starts(n,10 if kind=='polls' else 50)}
       if kind=='series':data['sessionCount']=2
       ev=call(owner,'/api/'+kind,data,'POST');id=ev['poll']['id'] if kind=='polls' else ev['id']
       route(g,('/p/' if kind=='polls' else '/s/')+id);sel='#vote' if kind=='polls' else '#series-vote';f=g.locator(sel);f.wait_for()
       share=g.locator('#guest-share' if kind=='polls' else '#series-guest-share');copybtn=share.locator('#share' if kind=='polls' else '#series-copy')
       assert share.evaluate('e=>e.open') != touch,(tag,'guest initial share')
       rows[f'{kind}-{n}-initial']={'name':geom(f.locator('input[name=name]')),'submit':geom(f.locator('button[type=submit]'))}
       snap(g,f'{kind}-{n}-initial')
       if touch:click(share.locator('summary'));assert share.evaluate('e=>e.open')
       click(copybtn);link=g.evaluate('()=>navigator.clipboard.readText()')
       assert link.startswith(base+('/p/' if kind=='polls' else '/s/')+id),(tag,'share link incorrect')
       if touch:click(share.locator('summary'));assert not share.evaluate('e=>e.open')
       f.locator('input[name=name]').fill('Sample visitor')
       items=f.locator('fieldset.ballot-row,fieldset.series-choice')
       for i,row in enumerate(items.all()):row.locator('input[value=yes]').check()
       zone=g.locator('#zone' if kind=='polls' else '#series-zone');zone.select_option('Asia/Tokyo')
       assert f.locator('input[name=name]').input_value()=='Sample visitor'
       assert f.locator('input[type=radio]:checked').count()==n
       assert f.locator('[data-response-progress] progress').evaluate('(e)=>[e.value,e.max]')==[n,n]
       assert share.evaluate('e=>e.open') != touch
       # Alternate actual preference across large/canonical cases.
       if n==nmax:g.emulate_media(reduced_motion='reduce')
       with g.expect_response(lambda res:res.request.method=='PUT' and res.url.endswith('/ballot')) as rr:click(f.locator('button[type=submit]'))
       assert rr.value.ok
       status=g.locator('[data-recorded-response]');status.wait_for()
       focus_inside(g,'[data-recorded-response]');actual=call(guest,'/api/'+kind+'/'+id)['mine']
       assert actual and len(actual['choices'])==n and set(actual['choices'].values())=={'yes'}
       rows[f'{kind}-{n}-saved']=geom(status);snap(g,f'{kind}-{n}-saved')
       if kind=='series' and touch:
        click(g.locator('#series-view-results'));focus_inside(g,'#series-results-heading');snap(g,f'series-{n}-result')
        click(g.locator('#series-back-response'));focus_inside(g,'#series-response-heading');assert f.locator('input[type=radio]:checked').count()==n
       g.reload();f.wait_for()
       # A returning guest opens the response editor; all stored choices must
       # be present before navigating to the results' persistent receipt.
       assert f.locator('input[type=radio]:checked').count()==n
       assert len(call(guest,'/api/'+kind+'/'+id)['mine']['choices'])==n
       if kind=='polls':click(g.locator('[data-tab="results"]'))
       g.locator('[data-recorded-response]').wait_for()
       g.emulate_media(reduced_motion='no-preference')
     # Team long current list, one archived item. Shortcuts are contextual, not data filters.
     team=call(owner,'/api/workspaces',{'name':'Reading team' if lang=='en' else '读书小组'},'POST')['workspace']
     polls=[call(owner,'/api/polls',{'title':f'Sample activity {i}','timezone':'UTC','duration':30,'slots':starts(2,i),'workspaceId':team['id']},'POST')['poll'] for i in range(25)]
     path='/api/polls/'+polls[-1]['id'];event=call(owner,path)['poll'];call(owner,path+'/lifecycle',{'replyDeadline':event.get('replyDeadline'),'paused':False,'archived':True,'revision':event['lifecycleRevision']},'PUT')
     route(host,'/workspaces/'+team['id']);host.locator('#team-current-count').wait_for();assert host.locator('#team-current-count').inner_text()=='24'
     shortcuts=host.locator('.team-section-links')
     assert shortcuts.is_visible()==touch
     if touch:
      invite=shortcuts.locator('[data-team-jump="team-invites"]');members=shortcuts.locator('[data-team-jump="team-members"]')
      rows['team-invite-shortcut']=geom(invite);snap(host,'team-shortcuts')
      click(invite);focus_inside(host,'#team-invites h2');snap(host,'team-invite-jump')
      host.locator('#team-invite-form select[name=role]').select_option('viewer')
      with host.expect_response(lambda r:r.request.method=='POST' and r.url.endswith('/invites')) as inv_result:click(host.locator('#team-invite-form button[type=submit]'))
      assert inv_result.value.ok;token=inv_result.value.json()['token']
      host.locator('#team-invite-url').wait_for();assert token in host.locator('#team-invite-url').input_value()
      click(host.locator('#team-invites [data-team-jump="team-activities"]'));focus_inside(host,'#team-activities h2');assert host.locator('[data-team-archived="false"]').get_attribute('aria-pressed')=='true'
      click(host.locator('[data-team-archived="true"]'));host.wait_for_function('()=>document.querySelectorAll("#team-poll-list a").length===1')
      click(members);focus_inside(host,'#team-members h2');snap(host,'team-member-jump')
      click(host.locator('#team-members [data-team-jump="team-activities"]'));focus_inside(host,'#team-activities h2');assert host.locator('[data-team-archived="true"]').get_attribute('aria-pressed')=='true' and host.locator('#team-poll-list a').count()==1
      # Real viewer role cannot access owner invitation action.
      call(guest,'/api/auth/register',{'name':'Sample Viewer','email':f'viewer-{tag}-{token_hex(3)}@example.test','password':pw},'POST')
      call(guest,'/api/workspaces/accept',{'token':token},'POST')
      route(g,'/workspaces/'+team['id']);assert g.locator('.team-section-links [data-team-jump="team-members"]').is_visible()
      assert not g.locator('[data-team-jump="team-invites"]').count() and not g.locator('#team-invite-form').count()
      click(g.locator('.team-section-links [data-team-jump="team-members"]'));focus_inside(g,'#team-members h2');assert not g.locator('[data-member-role]').count()
     # A confirmed activity gives the selected-day summary a real event. The
     # jump and disclosure routes must remain available without hiding data.
     event_title='Mobile confirmed event'
     schedule=call(owner,'/api/polls',{'title':event_title,'timezone':'UTC','duration':30,'slots':starts(2,2)},'POST')['poll']
     selected=call(owner,'/api/polls/'+schedule['id'])['poll']['slots'][0]
     call(owner,'/api/polls/'+schedule['id']+'/finalize',{'slotId':selected['id']},'POST')
     day=datetime.fromisoformat(selected['start'].replace('Z','+00:00')).astimezone(timezone(timedelta(hours=8))).date().isoformat()
     route(host,'/calendar');host.locator('#cal-zone').select_option('Asia/Shanghai')
     host.locator('#cal-zone').wait_for();host.wait_for_function('()=>!document.querySelector("#cal-next")?.disabled')
     for _ in range(3):
      target=host.locator(f'.calendar-cell[data-day="{day}"]')
      if target.count() and not target.evaluate('e=>e.classList.contains("calendar-out")'):break
      previous=host.locator('.calendar-toolbar h2').inner_text();click(host.locator('#cal-next'))
      host.wait_for_function('(m)=>document.querySelector(".calendar-toolbar h2")?.innerText!==m',arg=previous)
     else:raise AssertionError((tag,'confirmed date not accessible'))
     click(target);jump=host.locator('#calendar-agenda-jump')
     host.wait_for_function('(date)=>document.querySelector("#calendar-agenda-jump time")?.dateTime===date',arg=day)
     assert '1' in jump.locator('small').inner_text() and target.get_attribute('aria-pressed')=='true'
     rows['calendar-date-to-agenda']={'selected':geom(target),'jump':geom(jump)}
     click(jump);focus_inside(host,'#calendar-agenda-title')
     assert host.locator('#calendar-agenda-title time').get_attribute('datetime')==day
     assert host.locator('#calendar-agenda').get_by_text(event_title,exact=True).is_visible()
     rows['calendar-actual-agenda']=geom(host.locator('#calendar-agenda-title'))
     for sel in ('#calendar-actions','#calendar-subscription'):
      pane=host.locator(sel);assert not pane.evaluate('e=>e.open')
      click(pane.locator('summary'));assert pane.evaluate('e=>e.open')
      if sel=='#calendar-actions':
       control=pane.locator('#download-calendar');assert control.evaluate('e=>e.tagName==="BUTTON"')
       control.focus()
       with host.expect_download() as download,host.expect_response(lambda response:'/api/calendar.ics?' in response.url and response.request.method=='GET') as reply:
        control.press('Enter')
       assert reply.value.ok and reply.value.request.headers.get('x-rl-context')=='1'
       assert download.value.suggested_filename=='rendeloom-calendar.ics'
       assert b'BEGIN:VCALENDAR' in download.value.path().read_bytes()
       assert control.evaluate('e=>e===document.activeElement')
      else:assert pane.locator('#subscription-form select').count()==3
      click(pane.locator('summary'));assert not pane.evaluate('e=>e.open')
     # Two-stage appointment screen, ordinary and dense/full calendars. All
     # times are still genuine public choices. Returning restores the chosen
     # slot; finishing the next step retains the guest's existing fields.
     guest.clear_cookies()
     for variant,rules,step,n in [('ordinary',[['09:00','12:00'],['13:00','17:00']],30,14),('dense',[['09:00','17:00']],15,31),('full',[['00:00','24:00']],15,96)]:
      availability=call(owner,'/api/availability')['schedule']
      call(owner,'/api/availability',{'timezone':'Asia/Shanghai','weekly':[rules]*7,'exceptions':[],'version':availability.get('version',0)},'PUT')
      name=f'Mobile sample booking {variant}'
      booking=call(owner,'/api/appointment-types',{'title':name,'location':'Room','description':'A short meeting','duration':30,'step':step,'bufferBefore':0,'bufferAfter':0,'minNotice':0,'horizonDays':14,'dailyLimit':0,'active':True},'POST')['type']['id']
      route(g,'/book/'+booking)
      choice=g.locator('[data-day]').nth({'ordinary':1,'dense':2,'full':3}[variant]);choice.wait_for();day_id=choice.get_attribute('data-day');click(choice)
      times=api_starts(guest,base,booking,day_id);assert len(times)==n,(tag,variant,len(times))
      mapping=inventory(g,times)
      assert len(mapping)==n and not g.locator('#guest-booking').is_visible(), (tag,variant,'time step must not show guest form')
      late=show_start(g,mapping,times[-1]);g.evaluate('()=>scrollTo(0,0)')
      late_depth=geom(late);choosing_height=g.evaluate('()=>document.documentElement.scrollHeight')
      value=late.get_attribute('data-time');click(late)
      form=g.locator('#guest-booking');form.wait_for();person=form.locator('input[name=name]')
      focus_inside(g,'#guest-booking input[name=name]')
      assert not g.locator('.booking-date-pane').is_visible()
      change=g.locator('#change-booking-time');assert change.evaluate(VISIBLE)
      first_focus=geom(person);confirm_height=g.evaluate('()=>document.documentElement.scrollHeight')
      assert not g.locator('.booking-date-chooser').is_visible() and not g.locator('.booking-time-chooser').is_visible(),(tag,variant,'earlier stages remained visible')
      person.fill('Sample guest');form.locator('input[name=contact]').fill('mobile-sample@example.test');form.locator('textarea[name=note]').fill('Keep this note')
      # Use the explicit keyboard action, not scrolling through a hidden list.
      change.focus();change.press('Enter');g.locator('.booking-date-pane').wait_for()
      assert not form.is_visible() and g.locator('.booking-time-chooser').is_visible()
      focus_inside(g,f'[data-time="{value}"]');restored=geom(g.locator(f'[data-time="{value}"]'))
      assert g.locator(f'[data-time="{value}"]').get_attribute('aria-pressed')=='true'
      assert sorted(inventory(g,times))==times
      first=show_start(g,mapping,times[0]);click(first);focus_inside(g,'#guest-booking input[name=name]')
      assert [person.input_value(),form.locator('input[name=contact]').input_value(),form.locator('textarea[name=note]').input_value()]==['Sample guest','mobile-sample@example.test','Keep this note']
      assert g.locator(f'[data-time="{times[0]}"]').get_attribute('aria-pressed')=='true'
      if variant=='dense':
       g.set_viewport_size({'width':834,'height':1194});assert g.locator('.booking-date-pane').is_visible() and form.is_visible()
       g.set_viewport_size({'width':w,'height':h});assert not g.locator('.booking-date-pane').is_visible() and form.is_visible()
       assert person.input_value()=='Sample guest'
      rows['booking-'+variant]={'times':n,'late':late_depth,'focus':first_focus,'restored':restored,'selectionHeight':choosing_height,'confirmationHeight':confirm_height,'submit':geom(form.locator('button[type=submit]'))}
      if variant=='ordinary':
       with g.expect_response(lambda r:r.request.method=='POST' and r.url.endswith('/api/book/'+booking)) as response:click(form.locator('button[type=submit]'))
       assert response.value.ok;g.wait_for_url('**/booking/**');g.locator('.receipt-mark').wait_for()
       bookings=call(owner,'/api/bookings')['bookings'];mine=[b for b in bookings if b.get('typeId')==booking]
       assert len(mine)==1 and mine[0]['name']=='Sample guest'
      snap(g,'booking-'+variant)
     assert not errs,(tag,errs);results.append(dict(profile=tag,measured=rows));print(json.dumps(results[-1],ensure_ascii=False),flush=True)
     owner.close();guest.close()
   browser.close()
 finally:srv.terminate();srv.wait(timeout=7)
