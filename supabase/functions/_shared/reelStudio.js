// One bounded, declarative editing recipe. Never accept media URLs or executable expressions.
export const aspects=['9:16','1:1','16:9']
export const types=['media','logo','text','cta','music','voice']
export const animations=['none','fade','rise','slide','zoom']
export const masks=['none','rounded','circle']
export const isSound=k=>k==='music'||k==='voice'
export const isCopy=k=>k==='text'||k==='cta'
const exact=(obj,keys)=>obj&&typeof obj==='object'&&!Array.isArray(obj)&&Object.keys(obj).length===keys.length&&keys.every(k=>Object.hasOwn(obj,k))
const num=(v,min,max)=>Number.isFinite(v)&&v>=min&&v<=max
const str=(v,n)=>typeof v==='string'&&v.length<=n
export const color=v=>str(v,7)&&/^#[0-9a-f]{6}$/i.test(v)
const fields='kind from to trim x y size x2 y2 size2 volume opacity animation mask fit text ref color fill'.split(' ')
export function validStudio(doc,refs){
 if(!exact(doc,['version','aspect','duration','layers','background'])||doc.version!==1||!aspects.includes(doc.aspect)||!num(doc.duration,1,60)||!color(doc.background)||
    !Array.isArray(doc.layers)||!num(doc.layers.length,1,24))return false
 const used=new Set()
 for(const l of doc.layers){
   if(!exact(l,fields)||!types.includes(l.kind)||!num(l.from,0,doc.duration)||!num(l.to,l.from+.05,doc.duration)||
      !num(l.trim,0,300)||!num(l.volume,0,100)||!num(l.opacity,0,100)||
      ![l.x,l.y,l.x2,l.y2].every(n=>num(n,0,100))||![l.size,l.size2].every(n=>num(n,1,220))||
      !animations.includes(l.animation)||!masks.includes(l.mask)||!['contain','cover'].includes(l.fit)||
      !color(l.color)||!(l.fill==='none'||color(l.fill))||!str(l.text,300)||!str(l.ref,80))return false
   if(l.ref){
     if(isCopy(l.kind))return false
     if(/^file:[a-f0-9]{64}$/.test(l.ref))continue
     if(isSound(l.kind)||!refs.includes(l.ref))return false
     used.add(l.ref)
   }
 }
 return refs.length===used.size&&refs.every(id=>used.has(id))
}
export function validEnvelope(frames){
 if(!Array.isArray(frames)||frames.length!==1||!exact(frames[0],['studio','sources']))return false
 const {studio,sources}=frames[0]
 return Array.isArray(sources)&&sources.length<=10&&sources.every(f=>f?.aspect===studio?.aspect&&f.duration_ms===1000&&f.start_ms===0&&f.caption===''&&f.audio==='silent'&&f.fit==='contain')&&
   validStudio(studio,sources.map(f=>f.output_id))
}
