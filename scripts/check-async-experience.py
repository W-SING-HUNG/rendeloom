"""Local synthetic account; real HTTP, Chromium and controllable response latency."""
import asyncio, os, socket, tempfile, subprocess, urllib.request, time, shutil
from pathlib import Path
from urllib.parse import urlparse
from playwright.async_api import async_playwright

ROOT=Path(__file__).resolve().parents[1]
async def run(base):
 async with async_playwright() as p:
  chrome=os.environ.get("CHROME_BIN") or shutil.which("google-chrome") or shutil.which("chromium")
  if not chrome: raise RuntimeError("Set CHROME_BIN to an installed Chromium executable.")
  browser=await p.chromium.launch(executable_path=chrome,headless=True)
  try:
   ctx=await browser.new_context(locale="en-US",reduced_motion="reduce",viewport={"width":1440,"height":900})
   page=await ctx.new_page()
   registered=await ctx.request.post(base+"/api/auth/register",data={"email":"polish-check@example.test","name":"Polish Check","password":"Synthetic-Polish-384! Cedar"},headers={"Content-Type":"application/json","Origin":base})
   assert registered.status==201,registered.status
   observed={}
   async def delay(route):
    path=urlparse(route.request.url).path
    observed.setdefault(path,{})["start"]=round(time.monotonic()*1000)
    response=await route.fetch()
    await asyncio.sleep(.6)
    observed[path]["finish"]=round(time.monotonic()*1000)
    await route.fulfill(response=response)
   await page.route("**/api/appointment-types",delay)
   await page.route("**/api/availability",delay)
   t=time.monotonic()
   await page.goto(base+"/appointment-types?lang=en",wait_until="domcontentloaded")
   await page.get_by_role("heading",name="Booking links",level=1,exact=True).wait_for()
   print("INITIAL_TYPES_PAGE_MS",round((time.monotonic()-t)*1000),"REQUEST_TIMES_NORMALIZED",{k:{a:v-min(x["start"] for x in observed.values()) for a,v in d.items()} for k,d in observed.items()},flush=True)
   assert observed["/api/appointment-types"]["start"] < observed["/api/availability"]["finish"]
   assert observed["/api/availability"]["start"] < observed["/api/appointment-types"]["finish"], "Independent appointment reads must overlap"
   await page.unroute("**/api/appointment-types",delay)
   await page.unroute("**/api/availability",delay)
   gate=asyncio.Event()
   pending=asyncio.Event()
   async def delay_create(route):
    if route.request.method!="POST":return await route.continue_()
    res=await route.fetch()
    print("CREATE_RESPONSE_STATUS",res.status,flush=True)
    pending.set()
    await gate.wait()
    await route.fulfill(response=res)
   await page.route("**/api/polls",delay_create)
   await page.goto(base+"/new?lang=en",wait_until="domcontentloaded")
   await page.locator("#create [name=title]").fill("Synthetic delayed poll")
   await page.locator("#create button[type=submit]").click()
   await asyncio.wait_for(pending.wait(),5)
   # Navigate deliberately while the server has committed, but the response
   # has not yet reached the browser.
   await page.locator("#workbench-links a[href='/dashboard']").first.click()
   await page.locator("main[aria-busy=false]").wait_for(timeout=7000)
   before=urlparse(page.url).path
   gate.set()
   await page.wait_for_function("() => document.querySelector('#toast')?.textContent.includes('Poll created. Find it in My group polls')")
   after=urlparse(page.url).path
   polls=await ctx.request.get(base+"/api/polls")
   count=len((await polls.json())["polls"])
   print("POLL_NAV_BEFORE",before,"NAV_AFTER",after,"PERSISTED",count,flush=True)
   assert before==after=="/dashboard" and count==1

   await page.unroute("**/api/polls",delay_create)
   gate.clear();pending.clear()
   await page.route("**/api/series",delay_create)
   await page.goto(base+"/series/new?lang=en",wait_until="domcontentloaded")
   await page.locator("#series-create [name=title]").fill("Synthetic delayed series")
   await page.locator("#series-create button[type=submit]").click()
   await asyncio.wait_for(pending.wait(),5)
   await page.locator("#workbench-links a[href='/dashboard']").click(timeout=5000)
   await page.locator("main[aria-busy=false]").wait_for(timeout=5000)
   before=urlparse(page.url).path
   gate.set()
   await page.wait_for_function("() => document.querySelector('#toast')?.textContent.includes('Series created. Find it in Series plans')")
   after=urlparse(page.url).path
   series=await ctx.request.get(base+"/api/series")
   count=len((await series.json())["series"])
   print("SERIES_NAV_BEFORE",before,"NAV_AFTER",after,"PERSISTED",count,flush=True)
   assert before==after=="/dashboard" and count==1
   await page.unroute("**/api/series",delay_create)
   # The normal uninterrupted flows still take the organizer directly to
   # the newly created resource; the delayed operations were never repeated.
   for path,form,kind,api_path in [("/new","#create","p","polls"),("/series/new","#series-create","s","series")]:
    await page.goto(base+path+"?lang=en",wait_until="domcontentloaded")
    await page.locator(form+" [name=title]").fill("Synthetic uninterrupted "+kind)
    await page.locator(form+" button[type=submit]").click()
    await page.wait_for_url("**/"+kind+"/*")
    await page.locator("main[aria-busy=false]").wait_for(timeout=5000)
    loaded=await ctx.request.get(base+"/api/"+api_path)
    assert len((await loaded.json())[api_path])==2
   print("PASS: overlapping reads; 2 committed late saves preserve active route; 2 uninterrupted saves navigate correctly.")

  finally:
   await browser.close()

with tempfile.TemporaryDirectory(prefix="rl-async-polish-") as temp:
 with socket.socket() as sock:
  sock.bind(("127.0.0.1",0));port=sock.getsockname()[1]
 base=f"http://127.0.0.1:{port}"
 server=subprocess.Popen(["node","server/start.mjs"],cwd=ROOT,env={**os.environ,"HOST":"127.0.0.1","PORT":str(port),"DATABASE_PATH":str(Path(temp)/"temporary.sqlite"),"PUBLIC_ORIGIN":base},stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
 try:
  for _ in range(80):
   try:
    if urllib.request.urlopen(base+"/healthz",timeout=.3).status==200:break
   except OSError:time.sleep(.1)
  else:raise RuntimeError("service failed to start")
  asyncio.run(run(base))
 finally:
  server.terminate();server.wait(timeout=5)
