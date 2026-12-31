import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile,stat} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {createWorker} from '../src/worker.mjs';
import {diskAssets} from '../server/assets.mjs';

const root=new URL('../',import.meta.url);

test('reader guide: every link and fragment resolves through the application router',async()=>{
  const worker=createWorker(await diskAssets(fileURLToPath(new URL('public/',root))));
  const read=path=>worker.fetch(new Request('https://schedule.example.test'+path),{},{});
  for(const [guidePath,lang,htmlLang] of [['/guide','zh','zh-CN'],['/en/guide','en','en']]){
    const guide=await read(guidePath);assert.equal(guide.status,200);
    const body=await guide.text();
    assert.match(body,new RegExp('<html[^>]+lang="'+htmlLang+'"','i'));
    const targets=[...new Set([...body.matchAll(/\b(?:href|src)="([^"\n]+)"/g)].map(x=>x[1]))];
    for(const required of ['/demo','/new']){
      assert(targets.some(path=>{
        const target=new URL(path,'https://schedule.example.test');
        return target.pathname===required&&target.searchParams.get('lang')===lang;
      }),guidePath+' must link to '+required+' with its page language');
    }
    for(const target of targets){
      if(target.startsWith('#')){assert(body.includes('id="'+target.slice(1)+'"'),target);continue;}
      if(target.startsWith('/'))assert.equal((await read(target)).status,200,target);
    }
  }
});

test('repository reading paths: local links from the readme and guides refer to shipped files',async()=>{
  for(const name of ['README.md','README.en.md','CONTRIBUTING.md','CODE_OF_CONDUCT.md','SECURITY.md','docs/DEPLOYMENT.md','docs/LOCAL_DEVELOPMENT.md','docs/LOCAL_DEVELOPMENT.en.md','docs/SECURITY.md','docs/BOOKING.md','docs/CHANGELOG.md','docs/USER_GUIDE.en.md','docs/DESIGN.md','docs/MOTION.md']){
    const base=new URL(name,root),text=await readFile(base,'utf8');
    for(const [,target] of text.matchAll(/\]\(([^\s)]+)\)/g)){
      if(/^(?:[a-z]+:|\/|#)/i.test(target))continue;
      const file=new URL(target.split('#')[0],base);
      assert((await stat(file)).isFile(),name+' links to '+target);
    }
  }
});

test('missing English guide and help links return an English 404 without changing the explicit locale',async()=>{
  const worker=createWorker(await diskAssets(fileURLToPath(new URL('public/',root))));
  for (const [path,lang] of [['/en/guide-old','en'],['/en','en'],['/unknown?lang=en','en'],['/unknown','zh-CN'],['/en/guide-old?lang=zh','zh-CN']]) {
    const response=await worker.fetch(new Request('https://schedule.example.test'+path),{},{});
    assert.equal(response.status,404);
    const body=await response.text();
    assert(body.includes('<html lang="'+lang+'">'));
    assert(body.includes('name="robots" content="noindex"'));
    assert(body.includes('href="/?lang='+(lang==='en'?'en':'zh')+'"'));
  }
});
