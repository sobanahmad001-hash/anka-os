// Pin the HTTPS connection to a public IPv4 address and verify the certificate
// against the confirmed company hostname. Redirects require a new confirmed URL.
function publicAddress(ip:string){
 const n=ip.split('.').map(Number)
 if(n.length!==4||n.some(x=>!Number.isInteger(x)||x<0||x>255))return false
 const [a,b]=n
 return a>0&&a<224&&![10,127].includes(a)&&!(a===100&&b>=64&&b<=127)&&!(a===169&&b===254)&&!(a===172&&b>=16&&b<=31)&&!(a===192&&[0,2,88,168].includes(b))&&!(a===198&&[18,19,51].includes(b))&&!(a===203&&b===0)
}
export async function livePage(input:string){
 const site=new URL(input)
 if(site.protocol!=='https:'||site.port||site.username||site.password||!/^([a-z\d-]+\.)+[a-z]{2,}$/i.test(site.hostname))throw Error('A public HTTPS company domain is required')
 const ips=await Deno.resolveDns(site.hostname,'A',{signal:AbortSignal.timeout(3000)})
 if(!ips.length||!ips.every(publicAddress))throw Error('Unusable public website address')
 const tcp=await Deno.connect({hostname:ips[0],port:443,transport:'tcp',signal:AbortSignal.timeout(3000)})
 let connection:Deno.Conn=tcp
 const timer=setTimeout(()=>{try{connection.close()}catch{/* closed */}},6500)
 try{
 const tls=await Deno.startTls(tcp,{hostname:site.hostname});connection=tls
 const bytes=new TextEncoder().encode('GET '+site.pathname+' HTTP/1.1\r\nHost: '+site.hostname+'\r\nUser-Agent: AnkaSalesResearch/1\r\nAccept: text/html\r\nAccept-Encoding: identity\r\nConnection: close\r\n\r\n')
 let offset=0;while(offset<bytes.length)offset+=await tls.write(bytes.subarray(offset))
 const buffer=new Uint8Array(160000);let read=0
 while(read<buffer.length){const count=await tls.read(buffer.subarray(read));if(count===null)break;read+=count}
 const raw=new TextDecoder().decode(buffer.subarray(0,read));const end=raw.indexOf('\r\n\r\n'),headers=raw.slice(0,end)
 if(end<0||!/^HTTP\/1\.[01] 200 /.test(headers)||!/^content-type:\s*text\/html/im.test(headers))throw Error('Page unavailable or redirected')
 const text=raw.slice(end+4).replace(/\r\n[\da-f]+\r\n/gi,'').replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi,' ').replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').trim().slice(0,6000)
 if(text.length<80)throw Error('Insufficient page text')
 return {url:site.origin+site.pathname,date:new Date().toISOString().slice(0,10),text}
 }finally{clearTimeout(timer);try{connection.close()}catch{/* closed */}}
}
