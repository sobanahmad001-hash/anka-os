// Source acquisition is confined to the public Internet Archive endpoints.
// Prospect-controlled URLs are identifiers, never network destinations.
export async function archivedPage(input:string) {
 const site=new URL(input)
 if(site.protocol!=='https:'||site.username||site.password||site.port||!site.hostname.includes('.'))throw Error('Confirm a public HTTPS company website first.')
 site.search='';site.hash=''
 const opts={redirect:'error' as const,signal:AbortSignal.timeout(7000)}
 const lookup=await fetch('https://archive.org/wayback/available?url='+encodeURIComponent(site.href),opts)
 if(!lookup.ok)throw Error('Archive lookup unavailable.')
 const snap=(await lookup.json())?.archived_snapshots?.closest
 if(!snap?.available||!/^\d{14}$/.test(snap.timestamp))throw Error('No dated source snapshot available.')
 const url='https://web.archive.org/web/'+snap.timestamp+'id_/'+site.href
 const response=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(9000)})
 if(!response.ok||!response.body||!response.headers.get('content-type')?.includes('text/html'))throw Error('Source snapshot unreadable.')
 const reader=response.body.getReader(),decoder=new TextDecoder()
 let html='',bytes=0
 try{while(bytes<160000){const part=await reader.read();if(part.done)break;html+=decoder.decode(part.value.subarray(0,160000-bytes),{stream:true});bytes+=part.value.length}}finally{await reader.cancel()}
 const excerpt=html.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi,' ').replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').trim().slice(0,6000)
 if(excerpt.length<80)throw Error('Insufficient readable source material.')
 return {url,date:snap.timestamp.slice(0,4)+'-'+snap.timestamp.slice(4,6)+'-'+snap.timestamp.slice(6,8),text:excerpt,original:site.href}
}
