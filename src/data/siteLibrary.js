export const families=['theme','home','service','location','about','contact','article','archive']
export const themeDefaults={brand:'',accent:'#342453',font:'sans',nav:'/contact/',footer:''}
export const layoutDefaults={width:'narrow',align:'left',style:'plain'}

export function impact(pages,target,family){
  return pages.filter(page=>page.bound?.target===target&&(family==='theme'||page.bound.family===family))
    .sort((a,b)=>a.id.localeCompare(b.id))
}

const html=value=>String(value??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]))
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
    '<body><header>'+html(theme.brand)+'</header><h1>'+html(title)+'</h1><article data-anka-copy>'+html(body)+'</article>'+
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
