// Parse complete anchors only. Keep the label and the destination together.
// Never dial, submit forms, or fetch arbitrary outbound links.
const digits=s=>s.replace(/\D/g,'').replace(/^1(?=\d{10}$)/,'')
const decode=s=>s.replace(/&(?:nbsp|#160);/gi,' ').replace(/&#(x[0-9a-f]{1,4}|\d{1,5});/gi,(_,v)=>String.fromCharCode(/^x/i.test(v)?parseInt(v.slice(1),16):Number(v)))
export function observe(html,url){
 const found=[]
 const serviceLinks=new Set(),locations=new Set()
 function add(kind,proof){
  if(!found.some(x=>x.kind===kind))found.push({kind,proof})
 }
 const cleaned=html.replace(/<!--[\s\S]*?(?:-->|$)/g,' ').replace(/<(script|style|template|noscript|svg)\b[^>]*>[\s\S]*?(?:<\/\1>|$)/gi,' ')
 // Embedded and icon-only provider links may not have a text label.
 // A lead form can collect a request without confirming an appointment.
 for(const tag of cleaned.matchAll(/<(a|iframe)\b([^>]{1,4096})>/gi)){
  const attr=tag[1].toLowerCase()==='a'?/\shref\s*=\s*["']([^"']{1,450})["']/i:/\ssrc\s*=\s*["']([^"']{1,450})["']/i
  const href=tag[2].match(attr)?.[1]?.trim()||''
  if(/^https:\/\/book\.housecallpro\.com\/(?:lead-form|book)\//i.test(href))
   add('scheduler',/\/lead-form\//i.test(href)?'Housecall Pro service request form':'Housecall Pro booking link')
 }
 for(const m of cleaned.matchAll(/<a\b([^>]{1,4096})>([\s\S]{1,3500}?)<\/a\s*>/gi)){
  const href=decode(m[1].match(/\shref\s*=\s*["']([^"']{1,450})["']/i)?.[1]||'').trim()
  const label=decode(m[2].replace(/<[^>]+>/g,'')).replace(/\s+/g,' ').trim()
  if(href&&label.length<85){
   try{
    const dest=new URL(href,url)
    if(dest.origin===new URL(url).origin && dest.pathname!=='/' && !dest.hash && !dest.search){
     if(/\b(?:ac repair|air conditioning|heating|furnace|maintenance|hvac|heat pump|duct cleaning|installation|home valuation|property management)\b/i.test(label))serviceLinks.add(label)
     if(/\/(?:service-areas?|locations?|areas-we-serve|cities)\/[a-z0-9-]+/i.test(dest.pathname))locations.add(dest.pathname)
    }
    if(dest.protocol==='https:'&&/^(?:book\.housecallpro\.com|book\.servicetitan\.com)$/i.test(dest.hostname)&&/^(?:request service|schedule|book)\b/i.test(label))
     add('scheduler',label+' → '+dest.hostname)
    if(/^https:$/.test(dest.protocol)&&/^(book|schedule)(?: (?:now|online|an appointment|service))?$/i.test(label)&&/book|schedule|appointment|housecallpro|servicetitan/i.test(dest.hostname+dest.pathname)&&!dest.hash)
     add('scheduler',label+' → '+dest.hostname+dest.pathname.slice(0,90))
   }catch{/* Malformed links are ignored. */}
  }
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
 const text=decode(cleaned.replace(/<[^>]*>/g,' ')).replace(/&(?:middot|bull);/gi,'·').replace(/\s+/g,' ')
 const form=text.match(/\b(?:request (?:a |an )?(?:service|quote|estimate)|get (?:a |an )?(?:free )?estimate)\b/i)
 if(form&&/<form\b/i.test(cleaned))add('form',form[0]+' · form on page')
 const reviews=text.match(/\b(?:read (?:our |customer )?reviews|customer (?:raves|reviews|testimonials)|what our customers say|google reviews)\b/i)
 if(reviews)add('reviews',reviews[0])
 const local=text.match(/\b(?:cities we serve|service areas|areas we serve|communities we serve|neighborhood guides)\b/i)
 if(local)add('local',local[0])
 // Report what this page shows. A page sample cannot prove site-wide absence.
 const rating=text.match(/\b[1-5](?:\.\d)?(?![\d.])\s*(?:out of 5|stars?|★|\/\s*5)?\s*[-·•|/,() ]{0,12}(?:from |based on )?\d[\d,]{0,6}\+?\s+(?:Google |customer )?reviews\b/i)
 if(rating)add('rating',rating[0])
 if(/<(?:blockquote|q)\b/i.test(cleaned)&&reviews)add('testimonial','Review heading and quoted text on the same page')
 if(serviceLinks.size)add('service',Array.from(serviceLinks).slice(0,3).join(' · '))
 if(locations.size)add('area',Array.from(locations).slice(0,2).join(' · ').slice(0,165))
 const hours=text.match(/\b(?:24\/7 (?:emergency )?(?:repair|service|support|availability)|24.hour emergency service|same.day service)\b/i)
 if(hours&&!/\b(?:no|not|without|never|discontinued)\b/i.test(text.slice(Math.max(0,hours.index-42),hours.index)))add('hours',hours[0])
 for(const item of found)item.proof=item.proof.slice(0,185)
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
 return ['digit','different','booking','rating','hours','scheduler','service','area','form','testimonial','reviews','local','maps','social'].flatMap(k=>seen.get(k)||[])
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
