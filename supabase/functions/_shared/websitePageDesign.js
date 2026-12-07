import {validateWebsiteNavigationDestination} from './websiteNativeDesign.js'

import {websiteDesignFonts} from './websitePageDesignSchema.js'

const exact=(v,keys)=>{if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).sort().join()!==keys.split(' ').sort().join())throw Error('Exact design fields required')}
const text=(v,max=1000)=>{if(typeof v!=='string'||!v.trim()||v.length>max||/[<>\u0000-\u0008]/.test(v))throw Error('Bounded plain design text required')}
const list=(v,min,max)=>{if(!Array.isArray(v)||v.length<min||v.length>max)throw Error('Bounded design list required')}
const number=(v,min,max)=>{if(!Number.isFinite(v)||v<min||v>max)throw Error('Bounded design dimension required')}
const color=v=>{if(typeof v!=='string'||!/^#[0-9a-f]{6}$/i.test(v))throw Error('Six-digit design colour required')}
const key=v=>{if(typeof v!=='string'||!/^[a-z][a-z0-9_-]{0,63}$/.test(v))throw Error('Stable design key required')}

// Validates an unapproved model proposal. Identity and source bindings are always
// supplied separately by the server, never accepted from model output.
export function validateWebsitePageDesign(value,allowedPaths){
 exact(value,'brief site tokens content layout media review_notes')
 exact(value.brief,'objective audience intent conversion_goal rationale constraints evidence_gaps')
 for(const k of ['objective','audience','intent','conversion_goal','rationale'])text(value.brief[k],2000)
 for(const k of ['constraints','evidence_gaps']){list(value.brief[k],0,12);value.brief[k].forEach(x=>text(x))}
 exact(value.site,'title language navigation footer');text(value.site.title,120);text(value.site.footer,500)
 if(!/^[a-z]{2}(?:-[A-Z]{2})?$/.test(value.site.language))throw Error('Language required')
 exact(value.tokens,'palette typography spacing_unit radius')
 exact(value.tokens.palette,'background surface ink muted accent border');Object.values(value.tokens.palette).forEach(color)
 exact(value.tokens.typography,'heading_family body_family heading_weight body_weight')
 for(const k of ['heading_family','body_family'])if(!websiteDesignFonts.includes(value.tokens.typography[k]))throw Error('Available font family required')
 for(const k of ['heading_weight','body_weight'])if(![400,500,600,700].includes(value.tokens.typography[k]))throw Error('Supported font weight required')
 number(value.tokens.spacing_unit,4,12);number(value.tokens.radius,0,24)
 exact(value.content,'title summary sections');text(value.content.title,240);text(value.content.summary,800)
 list(value.content.sections,3,12)
 const keys=new Set(value.content.sections.map(s=>s.key));if(keys.size!==value.content.sections.length)throw Error('Duplicate section')
 const action=a=>{exact(a,'label path');text(a.label,80);validateWebsiteNavigationDestination(a.path);if(a.path.startsWith('#')?!keys.has(a.path.slice(1)):!allowedPaths.includes(a.path))throw Error('CTA must use a saved page or section')}
 list(value.site.navigation,1,8);value.site.navigation.forEach(action)
 for(const s of value.content.sections){
  exact(s,'key eyebrow heading paragraphs items action secondary_action');key(s.key);text(s.heading,240)
  if(s.eyebrow!=='')text(s.eyebrow,80)
  list(s.paragraphs,0,5);s.paragraphs.forEach(p=>text(p,1600));list(s.items,0,8)
  s.items.forEach(i=>{exact(i,'title body');text(i.title,100);text(i.body,800)})
  if(s.action!==null)action(s.action);if(s.secondary_action!==null)action(s.secondary_action)
 }
 list(value.media,0,4);const media=new Set()
 value.media.forEach(m=>{
  if(m?.kind==='photo_placement'){
   exact(m,'key kind description');key(m.key);text(m.description,500)
   if(media.has(m.key))throw Error('Duplicate media key')
   media.add(m.key);return
  }
  exact(m,'key kind description foreground background stroke_width');key(m.key);if(media.has(m.key)||m.kind!=='threshold_vector')throw Error('Unique authorized vector required');media.add(m.key);text(m.description,500);color(m.foreground);color(m.background);number(m.stroke_width,1,4)})
 exact(value.layout,'desktop mobile sections');exact(value.layout.desktop,'width max_content_width gutter');exact(value.layout.mobile,'width gutter')
 if(value.layout.desktop.width!==1440||value.layout.mobile.width!==390)throw Error('1440/390 review viewports required')
 number(value.layout.desktop.max_content_width,1000,1320);number(value.layout.desktop.gutter,24,120);number(value.layout.mobile.gutter,16,32)
 list(value.layout.sections,keys.size,keys.size)
 const used=new Set()
 value.layout.sections.forEach(s=>{
  exact(s,'source_key component desktop mobile surface media_key'+(Object.hasOwn(s,'effects')?' effects':''))
  if(s.effects){exact(s.effects,'hero sticky hover reveal');if(!['split','centered','immersive'].includes(s.effects.hero)||!['none','lift'].includes(s.effects.hover)||typeof s.effects.sticky!=='boolean'||typeof s.effects.reveal!=='boolean')throw Error('Supported section interactions required')}
  if(!keys.has(s.source_key)||used.has(s.source_key))throw Error('Exact section binding required');used.add(s.source_key)
  if(!['hero','prose','feature_grid','process','faq','call_to_action'].includes(s.component)||!['background','surface','ink'].includes(s.surface)||s.media_key!==null&&!media.has(s.media_key))throw Error('Supported section treatment required')
  for(const viewport of ['desktop','mobile']){const v=s[viewport];exact(v,'columns padding_top padding_bottom heading_size body_size alignment');number(v.columns,1,viewport==='mobile'?1:4);if(!Number.isInteger(v.columns))throw Error('Whole columns required');number(v.padding_top,16,160);number(v.padding_bottom,16,160);number(v.heading_size,24,viewport==='mobile'?56:100);number(v.body_size,16,24);if(!['left','center'].includes(v.alignment))throw Error('Supported alignment required')}
 })
 list(value.review_notes,1,12);value.review_notes.forEach(n=>text(n))
 if(JSON.stringify(value).length>60000)throw Error('Design proposal too large')
 return structuredClone(value)
}
