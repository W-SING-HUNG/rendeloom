import test from 'node:test';
import assert from 'node:assert/strict';
import {canonicalAddress,clientAddressResolver} from '../server/client-ip.mjs';

test('uses the socket address by default and trusts a single header only for the configured transport peer',()=>{
 const derive=clientAddressResolver(undefined);
 assert.equal(derive('192.0.2.10','192.0.2.50'),'192.0.2.10');
 const proxy=clientAddressResolver('::ffff:127.0.0.1');
 assert.equal(proxy('127.0.0.1','192.0.2.45'),'192.0.2.45');
 assert.equal(proxy('192.0.2.70','192.0.2.45'),'192.0.2.70');
 for(const header of [undefined,['192.0.2.50'],'192.0.2.1, 192.0.2.2','192.0.2.1:9010','host.example','2001:db8::1%test']) {
   assert.equal(proxy('127.0.0.1',header),'127.0.0.1');
 }
 assert.equal(proxy(null,'127.0.0.1'),'unknown');
});
test('normalizes equivalent IPv6 and IPv4-mapped addresses without trusting addresses by network range',()=>{
 assert.equal(canonicalAddress('2001:0db8:0000:0000:0000:0000:0000:0020'),'2001:db8::20');
 assert.equal(canonicalAddress('::ffff:c000:0280'),'192.0.2.128');
 assert.equal(canonicalAddress('::ffff:192.0.2.128'),'192.0.2.128');
 for(const configuration of ['192.0.2.0/24','127.0.0.1,::1','proxy.local'])assert.throws(()=>clientAddressResolver(configuration));
});
