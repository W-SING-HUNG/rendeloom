import test from 'node:test';
import assert from 'node:assert/strict';
import {networkKey,rateLimit} from '../src/rate-limit.mjs';
import {openDatabase} from '../server/database.mjs';

test('canonical network identity groups temporary IPv6 interface addresses while preserving distinct networks',()=>{
 assert.equal(networkKey('2001:db8:0:42::1'),'2001:0db8:0000:0042::/64');
 assert.equal(networkKey('2001:db8:0:42:aaaa:bbbb:cccc:dddd'),'2001:0db8:0000:0042::/64');
 assert.notEqual(networkKey('2001:db8:0:43::1'),networkKey('2001:db8:0:42::1'));
 assert.equal(networkKey('::ffff:192.0.2.55'),'192.0.2.55');assert.equal(networkKey('::ffff:c000:237'),'192.0.2.55');
 assert.equal(networkKey('192.0.2.55'),'192.0.2.55');assert.equal(networkKey('192.0.2.1,192.0.2.2'),'unknown');
 assert.equal(networkKey('fe80::1%eth0'),'unknown');assert.equal(networkKey('not_an_ip'),'unknown');
});
test('durable limits are atomic under concurrent operations, and give a bounded retry time',async t=>{
 const DB=openDatabase();t.after(()=>DB.close());
 const env={DB},b={scope:'example',identity:['test-network','event'],window:3600,max:4};
 const calls=await Promise.allSettled(Array.from({length:6},()=>rateLimit(env,[b])));
 assert.equal(calls.filter(r=>r.status==='fulfilled').length,4);
 for(const {reason} of calls.filter(r=>r.status==='rejected')){
   assert.equal(reason.status,429);const seconds=Number(reason.headers['Retry-After']);assert.ok(seconds>=1&&seconds<=3600);
 }
 assert.equal((await DB.prepare('SELECT count FROM auth_limits').first()).count,4);
});
