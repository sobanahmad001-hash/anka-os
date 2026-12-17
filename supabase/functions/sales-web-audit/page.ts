import {observe} from './observations.js'
// Pin the HTTPS connection to a public IPv4 address and verify the certificate
// against the confirmed company hostname. Redirects require a new confirmed URL.
function publicAddress(ip:string){
 const n=ip.split('.').map(Number)
 if(n.length!==4||n.some(x=>!Number.isInteger(x)||x<0||x>255))return false
 const [a,b]=n
 return a>0&&a<224&&![10,127].includes(a)&&!(a===100&&b>=64&&b<=127)&&!(a===169&&b===254)&&!(a===172&&b>=16&&b<=31)&&!(a===192&&[0,2,88,168].includes(b))&&!(a===198&&[18,19,51].includes(b))&&!(a===203&&b===0)
}
export async function livePage(input:string,hop=0):Promise<{url:string,date:string,text:string,about:string[],mail:string[],found:{kind:string,proof:string}[]}>{
 const site=new URL(input)
 if(site.protocol!=='https:'||site.port||site.search||site.hash||site.pathname.length>400||site.username||site.password||!/^([a-z\d-]+\.)+[a-z]{2,}$/i.test(site.hostname))throw Error('A public HTTPS company domain is required')
 const ips=await Deno.resolveDns(site.hostname,'A',{signal:AbortSignal.timeout(3000)})
 if(!ips.length||!ips.every(publicAddress))throw Error('Unusable public website address')
 const tcp=await Deno.connect({hostname:ips[0],port:443,transport:'tcp',signal:AbortSignal.timeout(3000)})
 let connection:Deno.Conn=tcp
 const timer=setTimeout(()=>{try{connection.close()}catch{/* closed */}},6500)
 try{
 const tls=await Deno.startTls(tcp,{hostname:site.hostname});connection=tls
 const bytes=new TextEncoder().encode('GET '+site.pathname+' HTTP/1.1\r\nHost: '+site.hostname+'\r\nUser-Agent: AnkaSalesResearch/1\r\nAccept: text/html\r\nAccept-Encoding: identity\r\nConnection: close\r\n\r\n')
 let offset=0;while(offset<bytes.length)offset+=await tls.write(bytes.subarray(offset))
 const buffer=new Uint8Array(2200000);let read=0
 while(read<buffer.length){const count=await tls.read(buffer.subarray(read));if(count===null)break;read+=count}
 const raw=new TextDecoder().decode(buffer.subarray(0,read));const end=raw.indexOf('\r\n\r\n'),headers=raw.slice(0,end)
 if(end>0&&hop<2&&/^HTTP\/1\.[01] (301|302|303|307|308) /.test(headers)){
  const dest=headers.match(/^location:\s*([^\r\n]+)/im)?.[1]
  if(dest){
   const target=new URL(dest.trim(),site)
   if(target.hostname.replace(/^www\./,'')===site.hostname.replace(/^www\./,'')&&!target.search&&target.pathname.length<256)
    return await livePage(target.href,hop+1)
  }
 }
 if(end<0||!/^HTTP\/1\.[01] 200 /.test(headers)||!/^content-type:\s*text\/html/im.test(headers))throw Error('Page unavailable or redirected')
 // Dechunk bytes before decoding so split labels and multibyte text survive.
 let body=buffer.subarray(new TextEncoder().encode(raw.slice(0,end+4)).length,read)
 if(/^transfer-encoding:\s*chunked/im.test(headers)){
  let pos=0,used=0
  while(pos<body.length){
   const next=body.indexOf(13,pos)
   if(next<0||next-pos>80||body[next+1]!==10)break
   const size=parseInt(new TextDecoder().decode(body.subarray(pos,next)),16)
   if(!Number.isFinite(size)||size<=0)break
   pos=next+2
   body.copyWithin(used,pos,Math.min(pos+size,body.length))
   used+=Math.min(size,body.length-pos)
   pos+=size+2
  }
  body=body.subarray(0,used)
 }
 const {cleaned:html,found}=observe(new TextDecoder().decode(body),site.href)
 const about:string[]=[]
 for(const match of html.matchAll(/<a\b[^>]*?\bhref\s*=\s*["']([^"'#?]{1,200})["']/gi)){
  try{
   const target=new URL(match[1],site)
   if(target.origin===site.origin&&!target.username&&!target.password&&/\/(about(?:[-_]us)?|our-(?:team|story|history|company|leadership)|meet-(?:the|our)-team|leadership|team|management|company|who-we-are|contact(?:-us)?|services|ac-repair|air-conditioning|heating|service-areas?|locations?|testimonials|reviews|book-online)(?:[/.\-_]|$)/i.test(target.pathname)&&!about.includes(target.href))about.push(target.href)
  }catch{/* malformed links are skipped */}
  if(about.length===8)break
 }
 const text=html.replace(/<!--[\s\S]*?-->/g,' ').replace(/\r\n[\da-f]+\r\n/gi,'').replace(/<(script|style|template|noscript|svg)\b[^>]*>[\s\S]*?<\/\1>/gi,' ').replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').replace(/&amp;/gi,'&').replace(/&(?:nbsp|#160);/gi,' ').replace(/&#(?:39|x27);/gi,"'").replace(/\s+/g,' ').trim().slice(0,30000)
 if(text.length<80)throw Error('Insufficient page text')
 const mail=[...html.matchAll(/<a\b[^>]*?href\s*=\s*["']mailto:([\w.+-]+@[\w.-]+)["'?]/gi)].slice(0,12).map(m=>m[1])
 return {mail,found,url:site.origin+site.pathname,date:new Date().toISOString().slice(0,10),text,about}
 }finally{clearTimeout(timer);try{connection.close()}catch{/* closed */}}
}
