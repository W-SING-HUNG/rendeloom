"""Real touch and keyboard checks of independent three-state ballot groups.

Uses an isolated local SQLite database and synthetic participants. No external
services, user data, or browser credentials are used. Set CHROME_BIN if needed.
"""
from datetime import datetime, timezone, timedelta
from pathlib import Path
from secrets import token_hex
from tempfile import TemporaryDirectory
from zoneinfo import ZoneInfo
from playwright.sync_api import sync_playwright
import json
import os
import shutil
import socket
import subprocess
import time
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
CHROME = os.environ.get('CHROME_BIN') or shutil.which('google-chrome') or shutil.which('chromium')
assert CHROME, 'Set CHROME_BIN to an installed Chromium executable.'
PROFILES = ((320, 720), (390, 844), (834, 1194), (1440, 900))
INTENTIONS = ('yes', 'maybe', 'no')
VISIBLE = '''e=>{const r=e.getBoundingClientRect(),hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
return r.top>=-1&&r.bottom<=innerHeight+1&&r.left>=-1&&r.right<=innerWidth+1&&(hit===e||e.contains(hit));}'''

def iso(dt):
    return dt.astimezone(timezone.utc).isoformat(timespec='seconds').replace('+00:00','Z')

def year_boundary(n):
    z=ZoneInfo('Asia/Shanghai')
    now=datetime.now(z)
    start=datetime(now.year,12,31,19 if n==18 else 15,tzinfo=z)
    if start <= now+timedelta(days=1):
        start=start.replace(year=start.year+1)
    return [iso(start+timedelta(minutes=30*i)) for i in range(n)]

def fold_times():
    z=ZoneInfo('America/New_York')
    day=datetime.now(timezone.utc).date()+timedelta(days=2)
    for i in range(370):
        d=day+timedelta(days=i)
        first=datetime(d.year,d.month,d.day,1,30,tzinfo=z,fold=0)
        second=first.replace(fold=1)
        if first.utcoffset()!=second.utcoffset() and second.utcoffset()<first.utcoffset():
            return [iso(first+timedelta(hours=-1)),iso(first),iso(second)]
    raise RuntimeError('Could not find a future clock fold.')

def geometry(page, matrix, labels, expected):
    result=matrix.evaluate('''e=>{
      const r=e.getBoundingClientRect(), rows=[...e.querySelectorAll('.vote-matrix-row')],
        shown=x=>getComputedStyle(x).display!=='none'&&x.getClientRects().length>0;
      return {width:r.width,overflow:document.documentElement.scrollWidth-document.documentElement.clientWidth,
        headers:[...e.querySelectorAll('.vote-matrix-header')].filter(shown).map(x=>x.innerText.split(/\\n+/).map(s=>s.trim()).filter(Boolean)),
        groups:rows.map(row=>({w:row.getBoundingClientRect().width,legend:row.querySelector('legend').textContent,
          dateShown:shown(row.querySelector('.vote-matrix-when strong')),when:row.querySelector('.vote-matrix-when').innerText,
          choices:[...row.querySelectorAll('label')].map(l=>{const b=l.getBoundingClientRect(),ui=l.querySelector('.vote-choice-ui').getBoundingClientRect(),p=row.getBoundingClientRect(),word=l.querySelector('.vote-choice-text');
            return {width:b.width,height:b.height,uiWidth:ui.width,uiHeight:ui.height,outside:Math.max(p.left-b.left,b.right-p.right,0),
                    text:word.textContent,textShown:getComputedStyle(word).position!=='absolute'};})}))};
    }''')
    assert result['overflow']<=1, result['overflow']
    assert len(result['groups'])==expected
    compact=result['width']<500
    if compact:
        assert len(result['headers'])==(expected+5)//6, result['headers']
        for header in result['headers']:
            assert header[1:]==labels, header
    else:
        assert not result['headers'], result['headers']
    for i,group in enumerate(result['groups']):
        assert len(group['choices'])==3 and len(group['legend'])>15,group
        assert [c['text'] for c in group['choices']]==labels
        assert all(c['width']>=43.9 and c['height']>=43.9 and c['uiWidth']>=43.9 and c['uiHeight']>=43.9 and c['outside']<=1 for c in group['choices']),group
        assert all(c['textShown']!=compact for c in group['choices']),group
        if i%6==0: assert group['dateShown'],group
    return result

with TemporaryDirectory(prefix='rendeloom-vote-matrix-') as tmp:
    with socket.socket() as sock:
        sock.bind(('127.0.0.1',0))
        port=sock.getsockname()[1]
    local=f'http://127.0.0.1:{port}'
    server=subprocess.Popen(['node','server/start.mjs'],cwd=ROOT,env={**os.environ,'HOST':'127.0.0.1','PORT':str(port),'DATABASE_PATH':str(Path(tmp)/'local.sqlite'),'PUBLIC_ORIGIN':local},stdout=subprocess.DEVNULL)
    try:
        for _ in range(120):
            try:
                if urllib.request.urlopen(local+'/healthz',timeout=.5).status==200: break
            except OSError: time.sleep(.1)
        else: raise RuntimeError('Local server did not become healthy.')
        with sync_playwright() as p:
            browser=p.chromium.launch(executable_path=CHROME,headless=True)
            for lang in ('en','zh'):
                labels=['Yes','Maybe','No'] if lang=='en' else ['可以','待定','不方便']
                for w,h in PROFILES:
                    touch=w<=834
                    profile=f'{lang}-{w}'
                    cfg={'viewport':{'width':w,'height':h},'is_mobile':touch,'has_touch':touch,'device_scale_factor':1,'locale':'en-US' if lang=='en' else 'zh-CN','timezone_id':'Asia/Shanghai','reduced_motion':'reduce'}
                    owner=browser.new_context(**cfg)
                    guest=browser.new_context(**cfg)
                    page=guest.new_page();page.set_default_timeout(16000)
                    errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
                    def call(c,path,data=None,method='GET'):
                        res=c.request.fetch(local+path,method=method,data=data,headers={'Origin':local,'X-RL-Language':lang,'Content-Type':'application/json'})
                        assert res.ok,(profile,path,res.status,res.text()[:100])
                        return res.json()
                    def press(locator):
                        locator.tap() if touch else locator.click()
                    call(owner,'/api/auth/register',{'name':'Ballot organizer','email':f'ballot-{token_hex(6)}@example.test','password':'Synthetic Ballot Participant 421!'},'POST')
                    samples=[]
                    for kind,count in (('polls',32),('series',18)):
                        # Both maximum-length ballots and local midnight/year boundary.
                        fixtures=[('year',year_boundary(count),'Asia/Shanghai')]
                        # Repeated local clock labels need distinct offset semantics on
                        # actual public pages, not just helper-level string checks.
                        if w in (320,1440): fixtures.append(('fold',fold_times(),'America/New_York'))
                        for fixture,starts,zone in fixtures:
                            payload={'title':'Reading group dates','timezone':zone,'duration':30,'slots':starts}
                            if kind=='series':payload['sessionCount']=2
                            data=call(owner,'/api/'+kind,payload,'POST')
                            event_id=data['poll']['id'] if kind=='polls' else data['id']
                            path='/api/'+kind+'/'+event_id
                            server_event=call(owner,path)['poll' if kind=='polls' else 'series']
                            slots=server_event['slots'];n=len(slots)
                            url=local+('/p/' if kind=='polls' else '/s/')+event_id+'?lang='+lang
                            assert page.goto(url,wait_until='networkidle').ok
                            form=page.locator('#vote' if kind=='polls' else '#series-vote')
                            matrix=form.locator('.vote-matrix');matrix.wait_for()
                            z=page.locator('#zone' if kind=='polls' else '#series-zone')
                            z.select_option(zone)
                            assert z.input_value()==zone
                            rows=matrix.locator('.vote-matrix-row')
                            assert form.locator('input[type=radio]').count()==n*3
                            assert form.locator('input[type=radio]:checked').count()==0
                            assert form.locator('[data-response-progress] progress').evaluate('e=>[e.value,e.max]')==[0,n]
                            dims=geometry(page,matrix,labels,n)
                            if fixture=='fold':
                                text=' '.join(g['when'] for g in dims['groups'])
                                assert text.count('01:30')==2 and ('GMT-4' in text or 'UTC-4' in text) and ('GMT-5' in text or 'UTC-5' in text),text
                                assert dims['groups'][1]['legend']!=dims['groups'][2]['legend']
                            else:
                                assert len(set(g['legend'] for g in dims['groups']))==n
                                # Date grouping actually reduces repeated visible dates.
                                assert sum(g['dateShown'] for g in dims['groups'])<n
                                assert any(('Jan 1' in g['legend'] or '1月1日' in g['legend'] or '1月1' in g['legend']) for g in dims['groups']) 
                            form.locator('input[name=name]').fill('Sample reader')
                            values={}
                            for i,slot in enumerate(slots):
                                row=rows.nth(i)
                                assert row.locator('legend').count()==1
                                val=INTENTIONS[i%3]
                                radio=row.get_by_role('radio',name=labels[i%3],exact=True)
                                assert radio.count()==1 and radio.get_attribute('required') is not None
                                label=row.locator('label.'+val)
                                press(label)
                                assert radio.is_checked(),(profile,kind,i)
                                values[slot['id']]=val
                            assert form.locator('[data-response-progress] progress').evaluate('e=>[e.value,e.max]')==[n,n]
                            # Native independent groups accept standard arrow keys.
                            last=rows.last
                            yes=last.locator('input[value=yes]')
                            yes.focus();yes.press('ArrowRight')
                            assert last.locator('input[value=maybe]').is_checked()
                            assert last.locator('input[value=maybe]').evaluate('e=>e===document.activeElement')
                            assert last.locator('label.maybe').evaluate(VISIBLE)
                            assert last.locator('label.maybe .vote-choice-ui').evaluate('e=>getComputedStyle(e).outlineStyle!=="none"&&parseFloat(getComputedStyle(e).outlineWidth)>=2')
                            values[slots[-1]['id']]='maybe'
                            # A local display-zone change must preserve every answer
                            # and the actual participant name; it changes presentation only.
                            z.select_option('Asia/Tokyo')
                            assert form.locator('input[name=name]').input_value()=='Sample reader'
                            assert form.locator('input[type=radio]:checked').count()==n
                            z.select_option(zone)
                            selected=form.locator('input[type=radio]:checked').evaluate_all('es=>es.map(e=>e.value)')
                            assert selected==[values[s['id']] for s in slots]
                            with page.expect_response(lambda res:res.request.method=='PUT' and res.url.endswith('/ballot')) as response:
                                press(form.locator('button[type=submit]'))
                            assert response.value.ok,(profile,kind,response.value.status)
                            receipt=page.locator('[data-recorded-response]');receipt.wait_for()
                            assert receipt.evaluate(VISIBLE) and receipt.evaluate('e=>document.activeElement===e'),(profile,kind,'receipt not visible/focused')
                            mine=call(guest,path)['mine']
                            assert mine and mine['choices']==values
                            page.reload()
                            form.wait_for()
                            assert form.locator('input[type=radio]:checked').evaluate_all('es=>es.map(e=>e.value)')==selected
                            if kind=='polls':press(page.locator('[data-tab="results"]'))
                            receipt.wait_for()
                            assert call(guest,path)['mine']['choices']==values
                            assert page.evaluate('()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1')
                            assert not errors,errors
                            samples.append({'ballot':kind,'fixture':fixture,'groups':n,'minTarget':min(c['width'] for g in dims['groups'] for c in g['choices']),
                                            'visibleHeaders':len(dims['headers']),'compact':dims['width']<500})
                    print(json.dumps({'profile':profile,'samples':samples,'result':'passed'},ensure_ascii=False),flush=True)
                    owner.close();guest.close()
            browser.close()
    finally:
        server.terminate()
        try: server.wait(timeout=6)
        except subprocess.TimeoutExpired: server.kill();server.wait()


# Exercise the language switch with unsaved votes on each form factor.
if __name__ == "__main__":
    import runpy
    runpy.run_path(str(Path(__file__).with_name("check-vote-language.py")),run_name="__main__")
