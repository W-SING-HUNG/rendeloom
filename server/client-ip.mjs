import { isIP } from 'node:net';

/** Only a single public/gateway-provided IP is allowed, never a forwarded chain or CIDR. */
export function canonicalAddress(value) {
  if (typeof value!=='string' || value.length>45 || value.includes('%')) return null;
  const s=value.trim();
  switch(isIP(s)){
    case 4: return s;
    case 6: {
      const host=new URL('http://['+s+']/').hostname.slice(1,-1);
      const mapped=/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(host);
      if(!mapped)return host;
      const hi=parseInt(mapped[1],16), lo=parseInt(mapped[2],16);
      return [hi>>>8,hi&255,lo>>>8,lo&255].join('.');
    }
    default: return null;
  }
}
export function clientAddressResolver(configuredProxy) {
  const trusted=canonicalAddress(configuredProxy);
  if(configuredProxy && !trusted)throw Error('TRUSTED_PROXY_IP must contain one literal IPv4 or IPv6 address.');
  return (peer,realIP)=>{
    const remote=canonicalAddress(peer);
    if(remote && trusted && remote===trusted)return canonicalAddress(realIP) || remote;
    return remote || 'unknown';
  };
}
