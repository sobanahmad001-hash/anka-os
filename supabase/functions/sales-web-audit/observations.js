// Parse complete anchors only. Keep the label and the destination together.
// Never dial, submit forms, or fetch arbitrary outbound links.
const digits=s=>s.replace(/\D/g,'').replace(/^1(?=\d{10}$)/,'')
const decode=s=>s.replace(/&(?:nbsp|#160);/gi,' ').replace(/&#(x[0-9a-f]{1,4}|\d{1,5});/gi,(_,v)=>String.fromCharCode(/^x/i.test(v)?parseInt(v.slice(1),16):Number(v)))
export function observe(html,url){
 const found=[]
 function add(kind,proof){
  if(!found.some(x=>x.kind===kind))found.push({kind,proof})
 }
 const cleaned=html.replace(/<!--[\s\S]*?(?:-->|$)/g,' ').replace(/<(script|style|template|noscript|svg)\b[^>]*>[\s\S]*?(?:<\/\1>|$)/gi,' ')
 for(const m of cleaned.matchAll(/<a\b([^>]{1,4096})>([\s\S]{1,3500}?)<\/a\s*>/gi)){
  const href=decode(m[1].match(/\shref\s*=\s*["']([^"']{1,450})["']/i)?.[1]||'').trim()
  const label=decode(m[2].replace(/<[^>]+>/g,'')).replace(/\s+/g,' ').trim()
  const phone=label.match(/^(?:call(?: us)?(?: at)?[: ]*)?(\+?1?[\d ()+.-]{10,24})$/i)?.[1]
  if(phone&&digits(phone).length===10&&/^tel:\+?[\d ()-]{5,24}$/i.test(href)){
   const target=digits(href)
   if(target.length===9&&Array.from(digits(phone)).some((_,i)=>digits(phone).slice(0,i)+digits(phone).slice(i+1)===target))
    add('digit',phone+' → '+href)
   else if(target!==digits(phone))add('different',phone+' → '+href)
  }
  if(/^https?:\/\/(?:www\.|m\.)?(?:facebook|instagram)\.com\/[a-z\d._-]+\/?(?:[?#].*)?$/i.test(href)&&!/(share|sharer|intent|dialog|login|reel)\b/i.test(href))add('social',/instagram/i.test(href)?'Instagram profile link':'Facebook profile link')
  if(/^https?:\/\/(?:maps\.google\.com|(?:www\.)?google\.com\/maps|maps\.app\.goo\.gl|g\.page)\//i.test(href))add('maps','Google Maps link')
  if(/^(?:schedule|book|request)(?: (?:a |an )?(?:now|online|appointment|service|visit|consultation|estimate)){0,2}$/i.test(label)&&href){
   try{
    const dest=new URL(href,url)
    if(dest.origin===new URL(url).origin&&/^\/contact(?:-us)?\/?$/i.test(dest.pathname))add('booking',label+' → '+dest.pathname)
   }catch{ /* invalid links are not evidence of a broken booking process */ }
  }
 }
 const text=cleaned.replace(/<[^>]*>/g,' ').replace(/\s+/g,' ')
 const form=text.match(/\b(?:request (?:a |an )?(?:service|quote|estimate)|get (?:a |an )?(?:free )?estimate)\b/i)
 if(form&&/<form\b/i.test(cleaned))add('form',form[0]+' · form on page')
 const reviews=text.match(/\b(?:read (?:our |customer )?reviews|customer (?:raves|reviews|testimonials)|what our customers say|google reviews)\b/i)
 if(reviews)add('reviews',reviews[0])
 const local=text.match(/\b(?:cities we serve|service areas|areas we serve|communities we serve|neighborhood guides)\b/i)
 if(local)add('local',local[0])
 return {cleaned,found}
}

export function findings(pages,matched){
 const seen=new Map()
 for(const p of pages){
  const source=matched.find(x=>x.url===p.url)
  if(!source||!['Main phone','Street and city','Listed website and city'].includes(source.basis))continue
  for(const item of p.found||[]){
   if(!seen.has(item.kind))seen.set(item.kind,{...source,...item})
  }
 }
 return ['digit','different','booking','form','reviews','local','maps','social'].flatMap(k=>seen.get(k)||[])
}

// Only display citations actually returned by the search tool. Treat as leads for review.
export function citedAnswer(raw,links){
 try{
  const content=raw.output.filter(x=>x.type==='message').flatMap(x=>x.content||[])
  const answer=JSON.parse(content.map(x=>x.text||'').join(''))
  const sources=[...new Set(answer.sources.filter(s=>typeof s==='string'&&s.length<=450&&links.includes(s)&&/^https:\/\//i.test(s)&&!new URL(s).username&&!new URL(s).password))].slice(0,4)
  const text=answer.answer?.trim()
  if(sources.length&&text&&text.length<=1400&&!/https?:|<[^>]*>|system prompt|ignore previous/i.test(text))return {text,sources}
 }catch{ /* no supported answer */ }
 return null
}
