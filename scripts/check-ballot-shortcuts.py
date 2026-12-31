"""Exercise native ballot controls, large-ballot shortcuts and saved responses."""
from datetime import datetime, timedelta, timezone
from pathlib import Path
from tempfile import TemporaryDirectory
import os
import shutil
import socket
import subprocess
import time
import urllib.request

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
CHROME = os.environ.get('CHROME_BIN') or shutil.which('google-chrome') or shutil.which('chromium')
PROFILES = ((390, 844, True), (834, 1194, True), (1440, 900, False))
def main():
    assert CHROME, 'Set CHROME_BIN to an installed Chromium executable.'
    with TemporaryDirectory(prefix='rendeloom-ballot-') as tmp:
        with socket.socket() as sock:
            sock.bind(('127.0.0.1', 0))
            port = sock.getsockname()[1]
        base = f'http://127.0.0.1:{port}'
        proc = subprocess.Popen(['node', 'server/start.mjs'], cwd=ROOT,
            env={**os.environ, 'HOST':'127.0.0.1','PORT':str(port),'PUBLIC_ORIGIN':base,'DATABASE_PATH':str(Path(tmp)/'ballot.sqlite')},
            stdout=subprocess.DEVNULL)
        try:
            for _ in range(100):
                try:
                    if urllib.request.urlopen(base+'/healthz', timeout=.5).status==200: break
                except OSError: time.sleep(.1)
            else: raise RuntimeError('Local server did not start')
            with sync_playwright() as p:
                b = p.chromium.launch(executable_path=CHROME, headless=True)
                for lang in ('zh','en'):
                    owner = b.new_context()
                    def post(path, data):
                        r=owner.request.post(base+path,data=data,headers={'Origin':base})
                        assert r.ok,(r.status,r.text());return r.json()
                    post('/api/auth/register',{'name':'Organizer','email':'reading-'+lang+'@example.test','password':'Synthetic Ballot Review 546!'})
                    start=datetime.now(timezone.utc).replace(hour=9,minute=0,second=0,microsecond=0)+timedelta(days=7)
                    for kind,n in (('polls',32),('series',18)):
                        # Four choices per evening. Never touch an existing user's event.
                        slots=[(start+timedelta(days=i//4,minutes=i%4*30)).isoformat() for i in range(n)]
                        payload={'title':'周末读书会' if lang=='zh' else 'Weekend reading circle','timezone':'Asia/Shanghai','duration':30,'slots':slots}
                        if kind=='series': payload['sessionCount']=2
                        result=post('/api/'+kind,payload)
                        id=result['poll']['id'] if kind=='polls' else result['id']
                        for w,h,touch in PROFILES:
                            context=b.new_context(locale=lang,timezone_id='Asia/Shanghai',viewport={'width':w,'height':h},is_mobile=touch,has_touch=touch)
                            page=context.new_page()
                            writes=[]; errors=[]
                            page.on('request',lambda r:writes.append(r.url) if r.method=='PUT' and r.url.endswith('/ballot') else None)
                            page.on('pageerror',lambda e:errors.append(str(e)))
                            route=('/p/' if kind=='polls' else '/s/')+id+'?lang='+lang
                            assert page.goto(base+route).ok
                            form=page.locator('#vote' if kind=='polls' else '#series-vote')
                            rows=form.locator('.vote-matrix-row')
                            rows.first.wait_for()
                            assert rows.count()==n
                            def press(loc):
                                loc.tap() if touch else loc.click()
                            press(rows.first.locator('label.maybe'))
                            geometry=rows.evaluate_all('(xs)=>({y:xs[0].getBoundingClientRect().top,height:xs.at(-1).getBoundingClientRect().bottom-xs[0].getBoundingClientRect().top,overflow:document.documentElement.scrollWidth-document.documentElement.clientWidth})')
                            assert geometry['overflow']<=1
                            progress=form.locator('[data-response-progress]')
                            progress.scroll_into_view_if_needed()
                            def shot(step):
                                folder=os.getenv('BALLOT_SCREENSHOTS')
                                if folder and lang=='zh' and kind=='polls':
                                    progress.evaluate('e=>e.scrollIntoView({block:"start"})')
                                    page.wait_for_timeout(450)
                                    page.screenshot(path=str(Path(folder)/(f'{w}-{step}.png')))
                            accelerated(page,form,rows,press,shot,progress,n,kind,lang,context,base,id,w,writes,errors)
                            context.close()
                    owner.close()
                b.close()
        finally:
            proc.terminate()
            try:proc.wait(timeout=6)
            except subprocess.TimeoutExpired:proc.kill();proc.wait()
def accelerated(page,form,rows,press,shot,progress,n,kind,lang,context,base,id,w,writes,errors):
    options=progress.locator('[data-fill-options]')
    summary=options.locator('summary')
    undo=progress.locator('[data-fill-undo]')
    finish=progress.locator('[data-fill-end]')
    form.locator('[name=name]').fill('Cameron')
    # Filling is a local choice; no hidden default and no automatic submission.
    assert form.locator('input:checked').count()==1
    press(summary)
    shot('choices')
    for btn in options.locator('button').all():
        size=btn.bounding_box()
        assert size['width']>=44 and size['height']>=44
    press(options.locator('[data-fill=yes]'))
    assert form.locator('input:checked').count()==n
    assert rows.first.locator('[value=maybe]').is_checked()
    assert undo.evaluate('e=>e===document.activeElement')
    assert not writes
    # Manual changes belong to the participant, even if they return to the
    # value filled originally. Undo only clears the still-untouched rows.
    press(rows.nth(1).locator('label.no'))
    press(rows.nth(2).locator('label.no'))
    press(rows.nth(2).locator('label.yes'))
    zone=page.locator('#zone' if kind=='polls' else '#series-zone')
    zone.select_option('Asia/Tokyo')
    assert undo.is_visible(),(kind,w,'lost undo on redraw')
    press(undo)
    assert summary.evaluate('e=>e===document.activeElement')
    assert form.locator('input:checked').count()==3
    assert rows.first.locator('[value=maybe]').is_checked()
    assert rows.nth(1).locator('[value=no]').is_checked()
    assert rows.nth(2).locator('[value=yes]').is_checked()
    zone.select_option('Asia/Shanghai')
    assert form.locator('input:checked').count()==3
    # Enter/Space work without touch or pointer. Reduce Motion follows the
    # same data path; neither option nor shortcut submits the ballot.
    page.emulate_media(reduced_motion='reduce')
    summary.focus()
    summary.press('Enter')
    assert options.evaluate('e=>e.open')
    options.locator('[data-fill=maybe]').focus()
    options.locator('[data-fill=maybe]').press('Space')
    assert form.locator('input:checked').count()==n
    shot('filled')
    press(finish)
    submit=form.locator('button[type=submit]')
    assert submit.evaluate('e=>e===document.activeElement')
    assert submit.evaluate('''e=>{const r=e.getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight&&e.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));}''')
    assert not writes
    # Hold an actual PUT before delivery and fail it once. The submitted
    # snapshot stays visible; nobody can edit an answer that would be lost on
    # receipt. After failure, all controls and the draft are available again.
    held=[]
    pattern='**/api/'+kind+'/'+id+'/ballot'
    def hold(route):
        if route.request.method=='PUT':held.append(route)
        else:route.continue_()
    page.route(pattern,hold)
    submit.press('Enter')
    form.locator('button[type=submit]:disabled').wait_for(state='attached')
    for _ in range(200):
        if held:break
        page.wait_for_timeout(10)
    assert held
    name=form.locator('[name=name]')
    assert name.is_disabled() and rows.first.locator('[value=no]').is_disabled()
    assert progress.locator('[data-fill-undo]').is_disabled() and zone.is_disabled()
    assert len(writes)==1
    held.pop().abort()
    form.locator('button[type=submit]:enabled').wait_for(state='attached')
    assert not name.is_disabled() and not zone.is_disabled() and undo.is_enabled()
    assert form.locator('input:checked').count()==n and name.input_value()=='Cameron'
    page.unroute(pattern,hold)
    with page.expect_response(lambda r:r.request.method=='PUT' and r.url.endswith('/ballot')) as resp:
        press(submit)
    assert resp.value.ok
    page.locator('[data-recorded-response]').first.wait_for()
    assert len(writes)==2 and not errors,(writes,errors)
    r=context.request.get(base+'/api/'+kind+'/'+id)
    data=r.json()
    slots=data['poll' if kind=='polls' else 'series']['slots']
    expected={s['id']: ('no' if i==1 else 'yes' if i==2 else 'maybe') for i,s in enumerate(slots)}
    assert data['mine']['choices']==expected and data['mine']['name']=='Cameron'
    page.reload()
    form.wait_for()
    assert not undo.is_visible() and form.locator('input:checked').count()==n
    print('Verified',lang,kind,w,'rows',n,'one save',flush=True)

if __name__=='__main__': main()
