export const families=['theme','home','service','location','about','contact','article','archive']
export const themeDefaults={brand:'',accent:'#342453',font:'sans',nav:'/contact/',footer:''}
export const layoutDefaults={width:'narrow',align:'left',style:'plain'}

export function impact(pages,target,family){
  return pages.filter(page=>page.bound?.target===target&&(family==='theme'||page.bound.family===family))
    .sort((a,b)=>a.id.localeCompare(b.id))
}

const html=value=>String(value??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]))
export function layoutCandidates(pages,theme,layout){
 if(!theme?.target||theme.family!=='theme'||layout?.target!==theme.target||
   !['home','service','location','about','contact'].includes(layout.family))return []
 return pages.filter(p=>p.target===theme.target&&p.approved&&p.package&&p.copy&&!p.blocked&&
  !['hold','reconcile','verification','prerequisite'].includes(p.state)&&
  (!p.bound||p.bound.family===layout.family&&p.bound.target===p.target&&
   (!p.bound.current||p.bound.layout!==layout.id||p.bound.theme!==theme.id||p.bound.copy!==p.copy)))
}

export function layoutBatch(pages,ids,theme,layout){
 const choices=layoutCandidates(pages,theme,layout).filter(p=>ids.includes(p.id))
 if(!ids.length||ids.length>30||choices.length!==ids.length||new Set(ids).size!==ids.length)throw Error('Review the selected pages and pattern again.')
 return choices.map(p=>({target:p.target,page:p.id,package:p.package,previous:p.bound?.id??null,
  copy:p.copy,original:p.bound?.original??null,theme:theme.id,layout:layout.id,family:layout.family,options:{}}))
}

function sectionCopy(body,sections,color){
 if(!sections)return html(body)
 const styles=sections.split(',')
 return String(body??'').split(/\r?\n[ \t]*\r?\n/).map((part,i)=>{
  const style=styles[i]==='accent'?'border-left:4px solid '+color+';padding:1em':
   styles[i]==='inset'?'padding:1em 2em;background-color:#f3f5f7;color:#21222a':''
  return '<p style="'+style+'">'+html(part)+'</p>'
 }).join('')
}
export function sitePreview({title,body,theme,layout,cta,seo,destination,family}){
  const color=/^#[a-f0-9]{6}$/i.test(theme.accent)?theme.accent:'#213047'
  const font=theme.font==='serif'?'Georgia,serif':'system-ui,sans-serif'
  const action=/^\/(?!\/)[\w/-]*$/.test(theme.nav)?theme.nav:'/'
  const site=/^https:\/\/[a-z0-9.-]+(:[0-9]+)?(\/[\w/-]*)?$/i.test(destination)?destination:''
  return '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">'+
    '<meta name="robots" content="noindex,nofollow"><title>'+html(seo?.title||title)+'</title><meta name="description" content="'+html(seo?.description)+'">'+
    '<style>*{box-sizing:border-box}body{background:white;color:#21222a;margin:auto;padding:clamp(1rem,5vw,3rem);font:17px/1.65 '+font+
    ';max-width:'+(layout.width==='wide'?1060:760)+'px;overflow-wrap:anywhere}header{font-weight:bold;padding:.8em 0;text-align:'+
    (layout.align==='center'?'center':'left')+';'+(layout.style==='banner'?'padding:1.5em;background:'+color+';color:white':'color:'+color)+
    '}h1{font-size:clamp(1.7rem,5vw,3.4rem);line-height:1.1}article{white-space:pre-wrap}a{color:'+color+'}footer{margin:2em 0;border-top:1px solid #ccc;padding-top:1em;font-size:.83em}</style>'+
    '<body><header>'+html(theme.brand)+'</header><h1>'+html(title)+'</h1><article data-anka-copy>'+sectionCopy(body,layout.sections,color)+'</article>'+
    (cta?'<p><a href="'+html(site+action)+'">'+html(cta)+'</a></p>':'')+
    (family==='archive'?'<p>WordPress lists published articles in the selected categories here.</p>':'')+
    '<footer>'+html(theme.footer)+'</footer></body></html>'
}
export async function mediaVersions(file,approved){
  if(!approved||file.size>30000000||file.type!==approved.mime)throw Error('Choose the approved original image, up to 30 MB.')
  const bytes=new Uint8Array(await file.arrayBuffer())
  const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),n=>n.toString(16).padStart(2,'0')).join('')
  if(hash!==approved.digest)throw Error('This image differs from the approved original.')
  const source=await createImageBitmap(file)
  const files={['original.'+file.type.split('/')[1]]:bytes}
  try {
    if(source.width*source.height>50000000)throw Error('Use an image up to 50 megapixels.')
    const canvas=document.createElement('canvas')
    for(const width of new Set([Math.min(source.width,768),Math.min(source.width,1600)])){
      canvas.width=width
      canvas.height=Math.max(1,Math.round(source.height*width/source.width))
      const ctx=canvas.getContext('2d')
      ctx.imageSmoothingQuality='high'
      ctx.drawImage(source,0,0,canvas.width,canvas.height)
      const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/webp',.88))
      if(blob?.type!=='image/webp')throw Error('This browser cannot encode WebP images.')
      files['optimized-'+width+'.webp']=new Uint8Array(await blob.arrayBuffer())
    }
    return files
  } finally {source.close()}
}

// Internal review packet. A page must be rechecked before importing even when
// this object describes a current binding. No raw page body or destination keys.
export function implementationBrief(page,layouts){
 if(!page?.target||!page.approved||page.blocked||['reconcile','verification'].includes(page.state))return null
 const binding=page.bound
 const current=binding?.current&&binding.target===page.target
 const theme=current&&layouts.find(l=>l.target===page.target&&l.family==='theme'&&l.id===binding.theme)
 const layout=current&&layouts.find(l=>l.target===page.target&&l.family===binding.family&&l.id===binding.layout)
 return {
   title:page.title,path:page.path,scope:'Internal planning only. No release permission.',
   request:theme&&layout?'Reuse approved layout':'Review design and propose a reusable layout before binding',
   pattern:theme&&layout?{family:layout.family,revision:layout.revision,theme:theme.revision,binding:binding.revision}:null,
   checks:['Open this page in Project Work and verify approved copy, SEO and the selected desktop and mobile Figma frames.',
     'Keep the build on staging. Return the draft link, template version and screenshots to this assignment.',
     'Test responsive layout, navigation, forms, accessibility and metadata. Record QA against this exact revision.',
     'Resolve any changed selection and obtain separate publication approval.']
 }
}
