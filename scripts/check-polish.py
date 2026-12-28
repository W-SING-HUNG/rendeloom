"""End-user interface state, motion preference, and responsive readability checks.

Uses a local ephemeral SQLite database, real Chromium and synthetic accounts.
Run with an existing Chromium binary (CHROME_BIN may override detection).
"""
from datetime import datetime, timedelta, timezone
from pathlib import Path
from secrets import token_hex
from tempfile import TemporaryDirectory
from playwright.sync_api import sync_playwright
from booking_picker_test import api_starts, inventory, show_start
import os, shutil, socket, subprocess, time, urllib.request

ROOT=Path(__file__).resolve().parents[1]
CHROME=os.environ.get('CHROME_BIN') or shutil.which('google-chrome') or shutil.which('chromium')
if not CHROME:raise SystemExit('Set CHROME_BIN to an installed Chrome/Chromium.')
PROFILES=((320,844,True),(834,1194,True),(1440,900,False))

# Inspect ordinary words in the rendered text ranges of short status controls
# and titles rather than treating a page-wide scroll width as sufficient.
BROKEN_WORDS='''e=>{const w=document.createTreeWalker(e,NodeFilter.SHOW_TEXT);let n;const bad=[];while(n=w.nextNode())for(const m of n.textContent.matchAll(/[A-Za-z]{4,24}/g)){const r=document.createRange();r.setStart(n,m.index);r.setEnd(n,m.index+m[0].length);const ys=new Set([...r.getClientRects()].filter(x=>x.width>0&&x.height>0).map(x=>Math.round(x.top)));if(ys.size>1)bad.push(m[0]);}return bad;}'''
HIT='''()=>{const e=document.activeElement,r=e?.getBoundingClientRect();if(!r||r.width<=0||r.height<=0)return false;const x=r.x+r.width/2,y=r.y+r.height/2,hit=document.elementFromPoint(x,y);return x>=0&&y>=0&&x<innerWidth&&y<innerHeight&&(hit===e||e.contains(hit));}'''
with TemporaryDirectory(prefix='rendeloom-experience-') as temporary:
    with socket.socket() as sock:sock.bind(('127.0.0.1',0));port=sock.getsockname()[1]
    base=f'http://127.0.0.1:{port}'
    server=subprocess.Popen(['node','server/start.mjs'],cwd=ROOT,env={**os.environ,'HOST':'127.0.0.1','PORT':str(port),'DATABASE_PATH':str(Path(temporary)/'local.sqlite'),'PUBLIC_ORIGIN':base})
    try:
        for _ in range(100):
            try:
                if urllib.request.urlopen(base+'/healthz',timeout=.5).status==200:break
            except OSError:time.sleep(.1)
        else:raise RuntimeError('Local app did not become healthy')
        with sync_playwright() as p:
            browser=p.chromium.launch(executable_path=CHROME,headless=True)
            for lang in ('en','zh'):
                for width,height,touch in PROFILES:
                    cfg={'viewport':{'width':width,'height':height},'has_touch':touch,'is_mobile':touch,'device_scale_factor':1,
                         'locale':'en-US' if lang=='en' else 'zh-CN','timezone_id':'Asia/Shanghai','reduced_motion':'no-preference'}
                    ctx=browser.new_context(**cfg);page=ctx.new_page();errors=[];page.on('pageerror',lambda e:errors.append(str(e)));tag=(lang,width,height)
                    def route(path):
                        response=page.goto(base+path+('?lang='+lang),wait_until='networkidle')
                        assert response and response.ok,(tag,path)
                        page.locator('main h1').wait_for(state='visible')
                        assert page.locator('html').get_attribute('lang')==('en' if lang=='en' else 'zh-CN'),tag
                    def geometry():
                        a,b=page.evaluate('()=>[document.documentElement.clientWidth,document.documentElement.scrollWidth]')
                        assert a==width and b<=a+1,(tag,a,b)
                    def click(loc):loc.tap() if touch else loc.click()
                    def req(path,data=None,method='GET'):
                        res=ctx.request.fetch(base+path,method=method,data=data,headers={'Origin':base,'Content-Type':'application/json','X-RL-Language':lang})
                        assert res.ok,(tag,path,res.status);return res.json()
                    def no_word_break(loc):
                        if lang=='en':
                            for element in loc.all():
                                if element.is_visible():assert not element.evaluate(BROKEN_WORDS),(tag,element.inner_text(),element.evaluate(BROKEN_WORDS))
                    route('/')
                    # Native actions must leave their final selection directly usable.
                    for n in (1,2,0,2,0):click(page.locator(f'[data-suite="{n}"]'))
                    assert page.locator('[data-suite="0"]').get_attribute('aria-pressed')=='true'
                    assert page.locator('#hero-start').get_attribute('href').split('?')[0]=='/new'
                    click(page.locator('[data-suite="1"]'))
                    page.emulate_media(reduced_motion='reduce')
                    # Changing OS/browser preference in-flight must cancel nonessential preview motion.
                    page.wait_for_timeout(100)
                    assert page.evaluate('''()=>!document.getAnimations().some(a=>{const e=a.effect?.target,d=a.effect?.getComputedTiming().duration;return e?.closest('#preview')&&(a.playState==='running'||a.pending)&&typeof d==='number'&&d>10;})'''),(tag,'preview motion continues after reduced-motion preference')
                    click(page.locator('[data-suite="2"]'))
                    assert page.locator('[data-suite="2"]').get_attribute('aria-pressed')=='true'
                    assert page.locator('#hero-start').get_attribute('href').split('?')[0]=='/appointment-types'
                    geometry();page.emulate_media(reduced_motion='no-preference')
                    req('/api/auth/register',{'name':'Sample organizer','email':f'polish-{lang}-{width}-{token_hex(3)}@example.test','password':'Synthetic Polish 3179 Example!'},'POST')
                    route('/dashboard');geometry()
                    assert not page.locator('#filters:visible').count(),(tag,'empty workbench has unused filters')
                    team=req('/api/workspaces',{'name':'Community readers'},'POST')['workspace']
                    now=datetime.now(timezone.utc)+timedelta(days=4)
                    def starts(offset):return [(now+timedelta(days=offset+i)).isoformat(timespec='seconds').replace('+00:00','Z') for i in range(3)]
                    titles=['Weekly planning with the international reading community','Afternoon meetings in the library','Confirmed community gathering','Archived conversation']
                    def create_poll(i,space=None):return req('/api/polls',{'title':titles[i],'location':'Community room','timezone':'UTC','duration':30,'slots':starts(5*i),'workspaceId':space},'POST')['poll']
                    polls=[create_poll(i,team['id'] if i==0 else None) for i in range(4)]
                    def update(i,paused=False,archived=False):
                        path='/api/polls/'+polls[i]['id'];e=req(path)['poll'];req(path+'/lifecycle',{'replyDeadline':e.get('replyDeadline'),'paused':paused,'archived':archived,'revision':e['lifecycleRevision']},'PUT')
                    update(1,paused=True);update(3,archived=True);path='/api/polls/'+polls[2]['id'];final=req(path)['poll'];req(path+'/finalize',{'slotId':final['slots'][0]['id']},'POST')
                    series=req('/api/series',{'title':'International community reading sessions','timezone':'UTC','duration':30,'slots':starts(21),'sessionCount':2,'workspaceId':team['id']},'POST')
                    route('/dashboard');no_word_break(page.locator('.activity-filter-field'));no_word_break(page.locator('.activity-list-row .tile-main strong'));geometry()
                    counts=page.locator('#filters option').evaluate_all(r'(els)=>Object.fromEntries(els.map(e=>[e.value,Number(e.textContent.match(/\((\d+)\)$/)[1])]))')
                    assert counts=={'all':3,'open':1,'closed':1,'final':1,'archived':1},(tag,counts)
                    for mode,index in [('open',0),('closed',1),('final',2),('archived',3)]:
                        page.locator('#filters').select_option(mode);assert page.get_by_text(titles[index],exact=True).is_visible()
                        assert all(not page.get_by_text(t,exact=True).is_visible() for i,t in enumerate(titles) if i!=index)
                    page.locator('#filters').select_option('all');page.locator('#poll-space').select_option(team['id']);assert page.get_by_text(titles[0],exact=True).is_visible() and not page.get_by_text(titles[1],exact=True).is_visible()
                    page.locator('#poll-space').select_option('all');page.locator('#search').fill('no-match-zzzxxy');assert all(not page.get_by_text(x,exact=True).is_visible() for x in titles)
                    click(page.locator('#clear-poll-filters'));assert page.locator('#search').input_value()=='' and page.locator('#poll-space').input_value()=='all' and page.locator('#filters').input_value()=='all' and page.locator('#search').evaluate('(e)=>e===document.activeElement')
                    assert all(page.get_by_text(t,exact=True).is_visible() for t in titles[:3]);geometry()
                    route('/p/'+polls[0]['id']);no_word_break(page.get_by_role('button',name='Refresh' if lang=='en' else '刷新',exact=True))
                    route('/calendar')
                    def calendar_date(expected):
                        date_label=page.locator('main h2 time');date_label.wait_for(state='visible')
                        assert date_label.get_attribute('datetime')==expected and date_label.inner_text()!=expected,(tag,date_label.inner_text(),expected)
                    initial=page.locator('.calendar-cell[aria-pressed=true]').get_attribute('data-day');calendar_date(initial)
                    event_day=datetime.fromisoformat(final['slots'][0]['start'].replace('Z','+00:00')).astimezone(timezone(timedelta(hours=8))).date().isoformat()
                    for _ in range(3):
                        target=page.locator(f'.calendar-cell[data-day="{event_day}"]')
                        if target.count():break
                        previous=page.locator('.calendar-toolbar h2').inner_text();click(page.locator('#cal-next'));page.wait_for_function('(m)=>document.querySelector(".calendar-toolbar h2")?.innerText!==m',arg=previous)
                    else:raise AssertionError((tag,'confirmed date inaccessible'))
                    click(target);page.locator(f'main h2 time[datetime="{event_day}"]').wait_for();calendar_date(event_day)
                    agenda=page.get_by_text(titles[2],exact=True);agenda.wait_for(state='visible');geometry()
                    if width==1440:
                        assert agenda.evaluate('(e)=>{const r=e.getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight;}'),(tag,'confirmed selected-day agenda below desktop fold')
                    req('/api/availability',{'timezone':'UTC','weekly':[[['00:00','24:00']]]*7,'exceptions':[],'version':0},'PUT')
                    appointment=req('/api/appointment-types',{'title':'Reading appointment','location':'Community room','duration':30,'step':15,'bufferBefore':0,'bufferAfter':0,'minNotice':0,'horizonDays':14,'dailyLimit':0,'active':True},'POST')['type']
                    # Guest response and booking must work without the host's session.
                    ctx.clear_cookies();page.emulate_media(reduced_motion='reduce')
                    def test_ballot(kind,event_id):
                        public='/p/' if kind=='polls' else '/s/'
                        path='/api/'+kind+'/'+event_id;f='#vote' if kind=='polls' else '#series-vote';zone='#zone' if kind=='polls' else '#series-zone'
                        route(public+event_id);form=page.locator(f);form.wait_for(state='visible')
                        def progress(n):
                            el=form.locator('[data-response-progress] progress');el.wait_for();page.wait_for_function('([sel,n])=>{const p=document.querySelector(sel+" [data-response-progress] progress");return p&&p.value===n&&p.max===3}',arg=[f,n]);assert el.evaluate('(e)=>[e.value,e.max]')==[n,3],(tag,kind,n)
                            label=form.locator('[data-selected-count]').inner_text();assert str(n) in label and '3' in label,(tag,label)
                        def choose(i,value):form.locator('fieldset.ballot-row,fieldset.series-choice').nth(i).locator(f'input[type="radio"][value="{value}"]').check()
                        def selected():return form.locator('fieldset.ballot-row input[type="radio"]:checked,fieldset.series-choice input[type="radio"]:checked').evaluate_all('(els)=>els.map(e=>e.value)')
                        def mine():return req(path).get('mine')
                        assert not page.locator('[data-recorded-response]').count() and not mine();progress(0)
                        no_word_break(form.locator('fieldset.ballot-row label.choice,fieldset.series-choice label.series-option'))
                        for row in form.locator('fieldset.ballot-row,fieldset.series-choice').all():
                            choice_sizes=row.locator('label.choice,label.series-option').evaluate_all('(xs)=>xs.map(e=>{const r=e.getBoundingClientRect();return [r.width,r.height];})')
                            assert len(choice_sizes)==3 and max(z[1] for z in choice_sizes)-min(z[1] for z in choice_sizes)<=2,(tag,'uneven availability options',choice_sizes)
                        form.locator('input[name=name]').fill('Sample guest');choose(0,'yes');progress(1);page.locator(zone).select_option('Asia/Tokyo')
                        progress(1);assert selected()==['yes'] and form.locator('input[name=name]').input_value()=='Sample guest'
                        choose(1,'maybe');choose(2,'no');progress(3);assert selected()==['yes','maybe','no']
                        assert not page.locator('[data-recorded-response]').count() and not mine()
                        click(form.locator('button[type=submit]'));page.locator('[data-recorded-response]').wait_for(state='visible')
                        recorded=mine();assert recorded and sorted(recorded['choices'].values())==['maybe','no','yes'],(tag,kind,'not actually stored')
                        if kind=='polls':page.locator('[data-tab="results"][aria-pressed=true]').wait_for();click(page.locator('[data-tab="vote"]'))
                        progress(3);assert selected()==['yes','maybe','no']
                        choose(0,'no');progress(3);assert selected()==['no','maybe','no'] and mine()['choices']==recorded['choices'],(tag,'draft falsely persisted')
                        if kind=='series':
                            hint=page.locator('[data-recorded-response]').inner_text();assert ('Submit again to save any changes.' in hint if lang=='en' else '修改后请再次提交' in hint),(tag,hint)
                        click(form.locator('button[type=submit]'));page.wait_for_function('''()=>!!document.querySelector('[data-recorded-response]')''')
                        # The server response can arrive just after the visible prior saved marker; bounded wait for actual new canonical choices.
                        for _ in range(50):
                            updated=mine()
                            if updated and sorted(updated['choices'].values())==['maybe','no','no']:break
                            time.sleep(.05)
                        else:raise AssertionError((tag,kind,'updated ballot not persisted'))
                        if kind=='polls':page.locator('[data-tab="results"][aria-pressed=true]').wait_for();click(page.locator('[data-tab="vote"]'))
                        click(page.locator('#withdraw'));dialog=page.locator('dialog[open]');dialog.wait_for();click(dialog.locator('button[value=ok]'))
                        page.locator('[data-recorded-response]').wait_for(state='hidden')
                        for _ in range(50):
                            if not mine():break
                            time.sleep(.05)
                        else:raise AssertionError((tag,kind,'withdraw did not remove server ballot'))
                        if kind=='polls' and not form.is_visible():click(page.locator('[data-tab="vote"]'))
                        progress(0);geometry()
                    test_ballot('polls',polls[0]['id']);test_ballot('series',series['id'])
                    route('/book/'+appointment['id']);page.emulate_media(reduced_motion='no-preference')
                    # Legitimate many-slot day: focusing a new guest form may not leave it off screen.
                    day=page.locator('.booking-days [data-day]').nth(1);day.wait_for(state='visible');day_id=day.get_attribute('data-day');click(day)
                    times=api_starts(ctx,base,appointment['id'],day_id);assert len(times)>30
                    mapping=inventory(page,times);first=show_start(page,mapping,times[0])
                    click(first);name=page.locator('#guest-booking input[name=name]');name.wait_for(state='visible')
                    page.wait_for_function(HIT,timeout=1500);assert name.evaluate('(e)=>e===document.activeElement'),(tag,'booking focus not actual field')
                    name.fill('Sample guest');page.emulate_media(reduced_motion='reduce')
                    if width<=600:
                        change=page.locator('#change-booking-time');assert change.is_visible() and not page.locator('.booking-date-pane').is_visible()
                        original_start=times[0];click(change);page.locator('.booking-time-chooser').wait_for()
                        restored=page.locator(f'[data-time="{original_start}"]');page.wait_for_function(HIT,timeout=1000)
                        assert restored.evaluate('(e)=>e===document.activeElement'),(tag,'selected time not restored')
                    second=show_start(page,mapping,times[1]);second.scroll_into_view_if_needed();click(second);name.wait_for(state='visible')
                    page.wait_for_function(HIT,timeout=1000);assert name.evaluate('(e)=>e===document.activeElement') and name.input_value()=='Sample guest',(tag,'selection loses saved draft or visible focus')
                    geometry();assert not errors,(tag,errors)
                    print(f'{lang} {width}x{height}: motion preference, status filters, actual poll/series progress-save-edit-withdraw, and visible booking focus passed.',flush=True)
                    ctx.close()
            browser.close()
    finally:
        server.terminate()
        try:server.wait(timeout=6)
        except subprocess.TimeoutExpired:server.kill();server.wait()
