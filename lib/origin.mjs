// Public deployments pin the external HTTPS origin. Loopback development uses
// the actual Host header because Next.js can normalize 127.0.0.1 to localhost.
export function trustedJsonOrigin(req, configured=process.env.NEXTPAY_PUBLIC_ORIGIN, env=process.env) {
  if(req.headers.get('content-type')?.split(';')[0].trim().toLowerCase()!=='application/json') return null;
  const origin=req.headers.get('origin');
  try {
    const url=new URL(origin);
    if(url.origin!==origin) return null;
    // A single Vercel deployment can serve several first-party addresses.
    // Only accept platform-provided names when the request targets that name.
    if(env.VERCEL==='1' && url.protocol==='https:' && url.host===req.headers.get('host')?.toLowerCase()){
      const hosts=[env.VERCEL_URL,env.VERCEL_BRANCH_URL];
      if(env.VERCEL_ENV==='production') hosts.push(env.VERCEL_PROJECT_PRODUCTION_URL);
      if(hosts.some(host=>host?.toLowerCase()===url.host)) return url;
    }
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
