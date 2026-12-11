const attr=(tag,name)=>new RegExp('\\s'+name+'\\s*=\\s*(?:"([^"]*)"|\\x27([^\\x27]*)\\x27|([^\\s>]+))','i').exec(tag)?.slice(1).find(x=>x!==undefined)
const words=text=>text.replace(/<[^>]*>/g,' ').replace(/&nbsp;/gi,' ').replace(/\s+/g,' ').trim()
export function inspectMarkup(html,address){
 const url=new URL(address)
 const clean=html.replace(/<!--[\s\S]*?(?:-->|$)/g,'')
 let schemas=0,invalid=0,faqSchema=false,breadcrumb=false
 for(const match of clean.matchAll(/<script\b([^>]{0,8192})>([\s\S]*?)<\/script\s*>/gi)){
  if(attr(' '+match[1],'type')?.toLowerCase()!=='application/ld+json')continue
  try{
   const data=JSON.parse(match[2])
   const nodes=(Array.isArray(data)?data:[data]).flatMap(n=>n?.['@graph']||n)
   const types=nodes.flatMap(n=>n?.['@type']||[])
   if(types.length)schemas++;else invalid++
   if(types.includes('FAQPage'))faqSchema=true
   if(types.includes('BreadcrumbList'))breadcrumb=true
  }catch{invalid++}
 }
 const body=clean.replace(/<(script|style|noscript|svg)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi,'')
 const main=body.match(/<main\b[^>]*>([\s\S]*?)<\/main\s*>/i)?.[1]||body.match(/<body\b[^>]*>([\s\S]*?)<\/body\s*>/i)?.[1]||body
 const images=[...main.matchAll(/<img\b[^>]{0,8192}>/gi)].map(m=>attr(m[0],'alt'))
 let internal=0,external=0,invalidLinks=0,unnamed=0,skipped=0,previous=0
 for(const m of main.matchAll(/<a\b([^>]{0,8192})>([\s\S]*?)<\/a\s*>/gi)){
  const href=attr(' '+m[1],'href')?.trim()
  if(href===undefined||/^(mailto:|tel:|#.+)/i.test(href))continue
  if(!href||href==='#'){invalidLinks++;continue}
  try{
   const link=new URL(href,url)
   if(!/^https?:$/.test(link.protocol)){invalidLinks++;continue}
   if(!words(m[2])&&!attr(' '+m[1],'aria-label')&&!attr(m[2],'alt')&&!attr(' '+m[1],'aria-labelledby'))unnamed++
   if(link.origin!==url.origin)external++
   else if(link.pathname!==url.pathname)internal++
  }catch{invalidLinks++}
 }
 for(const m of main.matchAll(/<h([1-6])\b/gi)){
  const n=Number(m[1]);if(previous&&n>previous+1)skipped++;previous=n
 }
 const text=words(main)
 return {h1s:[...body.matchAll(/<h1\b/gi)].length,skipped,images:images.length,missing:images.filter(a=>a===undefined).length,
  empty:images.filter(a=>a!==undefined&&!a.trim()).length,internal,external,invalidLinks,unnamed,schemas,invalid,breadcrumb,
  faqSchema,faq:/\b(?:faqs?|frequently asked questions)\b/i.test(text)||/<details\b/i.test(main),
  words:text.split(/\s+/).filter(Boolean).length,viewport:/<meta\b[^>]*name\s*=\s*["']?viewport\b/i.test(body)}
}
