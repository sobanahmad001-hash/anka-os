import test from 'node:test'

// Provider compatibility check for development. No credentials, phone numbers, or calls.
test('CallHippo public client and dialer embedding contract',async t=>{
 for(const address of ['https://d1x9dsge91xf6g.cloudfront.net/callhippo/files/ch-dialer.js','https://dialer.callhippo.com/dial?origin=embedded']){
  try{
   const res=await fetch(address,{credentials:'omit',signal:AbortSignal.timeout(10000)})
   const info=(...values)=>t.diagnostic('CallHippo check '+values.join(' '))
   info(new URL(res.url).origin,res.status,res.headers.get('content-type'),res.headers.get('x-frame-options'),res.headers.get('content-security-policy')?.match(/frame-ancestors[^;]*/)?.[0])
   if(!address.endsWith('.js')||!res.ok)continue
   const sdk=await res.text()
   info('size',sdk.length,'origins',Array.from(new Set(sdk.match(/https:\/\/[a-z0-9.-]+/gi))).slice(0,6))
   info('events',Array.from(new Set(sdk.match(/["'][A-Z][A-Z_]{3,}["']/g))))
   for(const key of ['window.addEventListener','/dial?origin=embedded','id="chFrame"','allow=','data.type','origin=embedded&to=','data.event','onload','READY','LOADED','postMessage']){
    const i=sdk.indexOf(key)
    info(key,i<0?'absent':sdk.slice(Math.max(i-98,0),i+157).replace(/\s+/g,' '))
   }
  }catch(e){t.diagnostic('CallHippo check unavailable '+e.message)}
 }
})
