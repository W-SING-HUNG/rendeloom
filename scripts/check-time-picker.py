"""Real booking and rescheduling hour picker, including dense DST cases.

Only a temporary local app and synthetic accounts are used. A controlled
server clock makes annual transition fixtures repeatable independent of CI day.
An independent HTTP read supplies the exact UTC slot set; the test enumerates
native hour options and real pager controls. These are browser simulations,
not physical device or assistive-technology certification.
"""
from datetime import date,datetime,timedelta,timezone
from pathlib import Path
from tempfile import TemporaryDirectory
from secrets import token_hex
from zoneinfo import ZoneInfo
from collections import Counter
from urllib.parse import urlparse,parse_qs
from playwright.sync_api import sync_playwright
from booking_picker_test import api_starts,inventory,show_start
import json,os,shutil,socket,subprocess,time,urllib.request

ROOT=Path(__file__).resolve().parents[1]
CHROME=os.environ.get('CHROME_BIN') or shutil.which('google-chrome') or shutil.which('chromium')
assert CHROME,'Set CHROME_BIN to an installed Chromium executable.'
YEAR=datetime.now(timezone.utc).year+1
def nth_sunday(month,n):
    first=date(YEAR,month,1)
    return (first+timedelta(days=(6-first.weekday())%7+7*(n-1))).isoformat()
CASES=[
    ('fall',nth_sunday(11,1),'America/New_York',[['00:00','01:00'],['01:00','01:01'],['01:01','01:02'],['01:02','01:03'],['01:03','01:04'],['01:04','01:05'],['01:05','01:06'],['01:06','24:00']],310),
    ('spring',nth_sunday(3,2),'America/New_York',[['00:00','24:00']],276),
]
FOCUS="""e=>{const r=e.getBoundingClientRect(),v=visualViewport,w=v?.width||innerWidth,h=v?.height||innerHeight,t=v?.offsetTop||0,l=v?.offsetLeft||0,x=r.x+r.width/2,y=r.y+r.height/2,hit=document.elementFromPoint(x,y);return e===document.activeElement&&r.top>=t-.5&&r.bottom<=t+h+.5&&r.left>=l-.5&&r.right<=l+w+.5&&(hit===e||e.contains(hit));}"""
def uid(text):return next(line for line in text.splitlines() if line.startswith('UID:'))
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=CHROME,headless=True)
    try:
        for case,day,zone,rules,n in CASES:
            with TemporaryDirectory(prefix='rendeloom-extreme-picker-') as temp:
                temp=Path(temp)
                clock=(datetime.fromisoformat(day+'T12:00:00+00:00')-timedelta(days=3)).isoformat()
                bootstrap=temp/'clock.mjs';bootstrap.write_text('Date.now = () => Date.parse('+json.dumps(clock)+');\n')
                with socket.socket() as sock:sock.bind(('127.0.0.1',0));port=sock.getsockname()[1]
                base=f'http://127.0.0.1:{port}'
                server=subprocess.Popen(['node','--import',str(bootstrap),'server/start.mjs'],cwd=ROOT,env={**os.environ,'HOST':'127.0.0.1','PORT':str(port),'DATABASE_PATH':str(temp/'local.sqlite'),'PUBLIC_ORIGIN':base},stdout=subprocess.DEVNULL)
                try:
                    for _ in range(100):
                        try:
                            if urllib.request.urlopen(base+'/healthz',timeout=.5).status==200:break
                        except OSError:time.sleep(.1)
                    else:raise RuntimeError('Controlled test server was unavailable')
                    for lang in ('en','zh'):
                        for w,h in ((320,720),(390,844)):
                            tag=f'{case}/{lang}/{w}';cfg={'viewport':{'width':w,'height':h},'device_scale_factor':1,'is_mobile':True,'has_touch':True,'timezone_id':zone,'locale':'en-US' if lang=='en' else 'zh-CN','reduced_motion':'reduce'}
                            owner=browser.new_context(**cfg);guest=browser.new_context(**cfg);page=guest.new_page();errors=[]
                            page.set_default_timeout(12000);page.on('pageerror',lambda e:errors.append(str(e)))
                            headers={'Origin':base,'Content-Type':'application/json','X-RL-Language':lang}
                            def req(context,path,data=None,method='GET'):
                                r=context.request.fetch(base+path,method=method,data=data,headers=headers)
                                assert r.ok,(tag,path,r.status)
                                return r.json()
                            req(owner,'/api/auth/register',{'name':'Synthetic time owner','email':f'picker-{case}-{lang}-{w}-{token_hex(3)}@example.test','password':'Distinct Time Picker Trial 9207! Birch'},'POST')
                            req(owner,'/api/availability',{'timezone':zone,'weekly':[rules]*7,'exceptions':[],'version':0},'PUT')
                            appointment=req(owner,'/api/appointment-types',{'title':'Synthetic time review','location':'Room','description':'','duration':5,'step':5,'bufferBefore':0,'bufferAfter':0,'minNotice':0,'horizonDays':14,'dailyLimit':0,'active':True},'POST')['type']['id']
                            r=page.goto(base+'/book/'+appointment+'?lang='+lang,wait_until='networkidle');assert r.ok
                            assert page.locator('.booking-date-chooser').is_visible() and not page.locator('.booking-time-chooser').is_visible()
                            page.locator(f'[data-day="{day}"]').tap();page.locator('.booking-time-chooser').wait_for()
                            expected=api_starts(guest,base,appointment,day);assert len(expected)==n,(tag,len(expected),n)
                            mapped=inventory(page,expected)
                            group_counts=Counter(v['group'] for v in mapped.values())
                            if case=='fall':
                                assert max(group_counts.values())>12 and any(v['page']>0 for v in mapped.values()),(tag,group_counts)
                                target=next(s for s in reversed(expected) if mapped[s]['page']>0)
                            else:
                                assert all(datetime.fromisoformat(s.replace('Z','+00:00')).astimezone(ZoneInfo(zone)).hour!=2 for s in expected)
                                target=expected[-1]
                            if case=='fall':
                                collisions={}
                                for s in expected:collisions.setdefault(datetime.fromisoformat(s.replace('Z','+00:00')).astimezone(ZoneInfo(zone)).strftime('%Y-%m-%d %H:%M'),[]).append(s)
                                fold=next(slots for slots in collisions.values() if len(slots)==2)
                                assert mapped[fold[0]]['group']!=mapped[fold[1]]['group'] and mapped[fold[0]]['label']!=mapped[fold[1]]['label'],(tag,fold)
                                for slot in fold:
                                    show_start(page,mapped,slot).tap()
                                    assert page.locator(f'[data-time="{slot}"]').get_attribute('aria-pressed')=='true'
                                    page.locator('#change-booking-time').tap()
                                    assert page.locator(f'[data-time="{slot}"]').evaluate(FOCUS)
                            def pick(slot,mapping=mapped):
                                show_start(page,mapping,slot).tap()
                                form=page.locator('#guest-booking');form.wait_for()
                                assert page.locator(f'[data-time="{slot}"]').get_attribute('aria-pressed')=='true'
                                assert form.locator('input[name=name]').evaluate(FOCUS),(tag,'actual intended field focus')
                                return form
                            def change(slot):
                                control=page.locator('#change-booking-time');control.focus();control.press('Enter')
                                row=page.locator(f'[data-time="{slot}"]');row.wait_for()
                                assert row.evaluate(FOCUS), (tag,'return must focus entire original chosen row',slot)
                            form=pick(target)
                            form.locator('input[name=name]').fill('Synthetic guest')
                            form.locator('input[name=contact]').fill('synthetic-contact@example.test')
                            form.locator('textarea[name=note]').fill('Keep this note')
                            change(target)
                            # A display-only timezone change must keep every canonical
                            # instant; repeated local clock labels may move to other hours.
                            other='Asia/Tokyo' if zone!='Asia/Tokyo' else 'UTC'
                            page.locator('#slot-zone').select_option(other)
                            assert page.locator(f'[data-time="{target}"]').get_attribute('aria-pressed')=='true'
                            shifted=inventory(page,expected)
                            latest=expected[-1];form=pick(latest,shifted)
                            assert [form.locator('input[name=name]').input_value(),form.locator('input[name=contact]').input_value(),form.locator('textarea[name=note]').input_value()]==['Synthetic guest','synthetic-contact@example.test','Keep this note']
                            change(latest)
                            # Date navigation resets selection but retains entered details.
                            page.locator('#change-booking-date').tap()
                            after=(date.fromisoformat(day)+timedelta(days=1)).isoformat()
                            page.locator(f'[data-day="{after}"]').tap();assert not page.locator('[data-time][aria-pressed=true]').count()
                            after_times=api_starts(guest,base,appointment,after);after_map=inventory(page,after_times)
                            first=after_times[0];form=pick(first,after_map)
                            assert form.locator('input[name=name]').input_value()=='Synthetic guest'
                            change(first);page.locator('#change-booking-date').tap();page.locator(f'[data-day="{day}"]').tap()
                            original=inventory(page,expected);form=pick(latest,original)
                            with page.expect_response(lambda res:res.request.method=='POST' and res.url.endswith('/api/book/'+appointment)) as created:
                                form.locator('button[type=submit]').tap()
                            assert created.value.status==201
                            page.wait_for_url('**/booking/**');page.locator('.receipt-mark').wait_for()
                            records=req(owner,'/api/bookings')['bookings']
                            assert len(records)==1 and records[0]['start']==latest and records[0]['typeId']==appointment and records[0]['note']=='Keep this note'
                            booking=records[0];bid=booking['id'];key=parse_qs(urlparse(page.url).fragment)['key'][0]
                            ics=owner.request.get(base+'/api/bookings/'+bid+'/calendar.ics');assert ics.ok;old_uid=uid(ics.text())
                            page.locator('#reschedule-booking').tap();page.locator('#move-panel').wait_for()
                            page.locator(f'[data-move-day="{day}"]').tap()
                            move_data=req(guest,'/api/bookings/'+bid+'/options',{'key':key,'from':day,'days':1},'POST')
                            move_times=sorted(s['start'] for s in move_data['slots'] if s['date']==day and s['start']!=latest)
                            move_map=inventory(page,move_times,'data-move-slot');replacement=move_times[0]
                            show_start(page,move_map,replacement,'data-move-slot').tap()
                            assert page.locator('#confirm-move').is_enabled()
                            page.locator('#change-move-time').tap();assert page.locator(f'[data-move-slot="{replacement}"]').evaluate(FOCUS)
                            show_start(page,move_map,replacement,'data-move-slot').tap()
                            page.locator('#confirm-move').tap();dialog=page.locator('dialog[open]');dialog.wait_for()
                            with page.expect_response(lambda res:res.request.method=='POST' and res.url.endswith('/api/bookings/'+bid+'/reschedule')) as moved:
                                dialog.locator('button[value=ok]').tap()
                            assert moved.value.ok;page.locator('#download-booking').wait_for();page.reload(wait_until='networkidle');page.locator('.receipt-mark').wait_for()
                            changed=req(owner,'/api/bookings/'+bid)['booking']
                            assert changed['id']==bid and changed['start']==replacement and changed['sequence']==booking['sequence']+1
                            assert len(req(owner,'/api/bookings')['bookings'])==1
                            ics=owner.request.get(base+'/api/bookings/'+bid+'/calendar.ics');assert ics.ok and uid(ics.text())==old_uid
                            assert page.evaluate('()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1') and not errors,(tag,errors)
                            print(tag,'actual available',n,'largest real hour',max(group_counts.values()),'actual booking/reschedule, unique record, stable UID, real focus, date/zone drafts passed',flush=True)
                            guest.close();owner.close()
                finally:
                    server.terminate();server.wait(timeout=8)
    finally:browser.close()
