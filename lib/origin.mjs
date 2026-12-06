// Public deployments pin the external HTTPS origin. Loopback development uses
// the actual Host header because Next.js can normalize 127.0.0.1 to localhost.
export function trustedJsonOrigin(req, configured=process.env.NEXTPAY_PUBLIC_ORIGIN) {
  if(req.headers.get('content-type')?.split(';')[0].trim().toLowerCase()!=='application/json') return null;
  const origin=req.headers.get('origin');
  try {
    const url=new URL(origin);
    if(url.origin!==origin) return null;
    if(configured){
      const expected=new URL(configured);
      if(expected.protocol!=='https:' || configured.replace(/\/$/,'')!==expected.origin || origin!==expected.origin) return null;
    }else{
      if(!['http:','https:'].includes(url.protocol) || !['localhost','127.0.0.1','[::1]'].includes(url.hostname)) return null;
      if(req.headers.get('host')?.toLowerCase()!==url.host) return null;
    }
    return url;
  }catch{return null;}
}
