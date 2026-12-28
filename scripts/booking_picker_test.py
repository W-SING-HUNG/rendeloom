"""Exercise the actual exposed booking time controls, never hidden fixture IDs.

Each available hour and any visible pages are selected through native controls.
The complete set is compared with an independently obtained real API response.
"""
def picker_root(page, attribute='data-time'):
    return page.locator('#times' if attribute=='data-time' else '#move-times')

def api_starts(context, base, booking_type, date):
    response=context.request.get(base+'/api/book/'+booking_type+'?from='+date+'&days=1')
    assert response.ok, (date,response.status)
    data=response.json()
    return sorted(s['start'] for s in data['slots'] if s['date']==date)

def inventory(page, expected, attribute='data-time', *, touch_target=44):
    host=picker_root(page,attribute)
    selector=host.locator('.time-picker-hour-select')
    expected=sorted(expected)
    if not expected:
        assert host.locator(f'button[{attribute}]').count()==0 and not selector.count()
        return {}
    selector.wait_for(state='visible')
    keys=selector.locator('option').evaluate_all('es=>es.map(e=>e.value)')
    assert keys and len(set(keys))==len(keys)
    original=selector.input_value()
    seen={}
    for key in keys:
        if selector.input_value()!=key:selector.select_option(key)
        prev=host.locator('[data-time-page="-1"]')
        nxt=host.locator('[data-time-page="1"]')
        # An hour can contain numerous legal starts if adjacent windows have
        # differing granularities. Traverse real pagination if present.
        for _ in range(100):
            if not prev.count() or not prev.is_visible() or not prev.is_enabled():break
            prev.click()
        else:raise AssertionError('Picker previous pages did not terminate')
        for index in range(100):
            rows=host.locator(f'button[{attribute}]')
            geometry=rows.evaluate_all('(es,a)=>es.map(e=>{const r=e.getBoundingClientRect(),s=getComputedStyle(e);return {id:e.getAttribute(a),name:e.getAttribute("aria-label"),w:r.width,h:r.height,visible:e.getClientRects().length>0&&s.visibility!=="hidden"&&s.visibility!=="collapse"&&r.width>0&&r.height>0};})',attribute)
            assert geometry and all(row['visible'] for row in geometry),(key,'empty/hidden hour')
            for entry in geometry:
                start=entry['id']
                assert start and start not in seen,(key,start,'duplicate canonical slot')
                assert entry['name'] and entry['w']>=touch_target and entry['h']>=touch_target,(key,entry)
                seen[start]={'group':key,'page':index,'label':entry['name']}
            if not nxt.count() or not nxt.is_visible() or not nxt.is_enabled():break
            nxt.click()
        else:raise AssertionError('Picker next pages did not terminate')
    assert sorted(seen)==expected,('actual visible choices differ from server',len(seen),len(expected),set(expected)-set(seen),set(seen)-set(expected))
    if selector.input_value()!=original:selector.select_option(original)
    return seen

def show_start(page, mapping, start, attribute='data-time'):
    host=picker_root(page,attribute)
    selector=host.locator('.time-picker-hour-select')
    info=mapping[start]
    if selector.input_value()!=info['group']:selector.select_option(info['group'])
    row=host.locator(f'button[{attribute}="{start}"]')
    if row.count() and row.is_visible():return row
    prev=host.locator('[data-time-page="-1"]')
    nxt=host.locator('[data-time-page="1"]')
    for _ in range(100):
        if not prev.count() or not prev.is_visible() or not prev.is_enabled():break
        prev.click()
    else:raise AssertionError('Previous pages did not terminate')
    for _ in range(info['page']):
        assert nxt.count() and nxt.is_visible() and nxt.is_enabled(),(start,'cannot reach target page')
        nxt.click()
    assert row.is_visible(),(start,'target canonical time not reachable')
    return row
