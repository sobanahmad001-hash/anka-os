export function releaseReview(state,inventory,replace) {
  const {post,theme,affected}=inventory
  if(post.post_id!==state.paired?.post || post.path!==state.paired?.path || post.post_type!=='page')throw Error('The paired WordPress page has changed.')
  if(replace&&(state.hold||state.design_source||state.shared_hold))throw Error('A separate site-wide review is required.')
  return {pages:[{qa_receipt_id:state.source.qa,approval_id:state.source.approval,operation:'replace',
    post_id:post.post_id,expected_post_revision:post.revision,expected_post_sha256:post.sha256,
    ...(state.design_source?{source_kind:'website_design',source_id:state.source.id}:{})}],
    theme_change:{mode:replace?'replace':'retain',expected_sha256:theme,sitewide_impact_acknowledged:replace,
      affected_posts:replace?affected.map(({post_id,revision,sha256})=>({post_id,revision,sha256})):[]}}
}

// Parse into a document with no browsing context. Only inline styling and
// embedded image/font data may render. Forms, navigation and scripts stay inert.
export async function inspectStaging(file,state) {
  if(!file||file.size>6000000||!file.size)throw Error('Choose a standalone HTML export up to 6 MB.')
  const bytes=await file.arrayBuffer()
  const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),x=>x.toString(16).padStart(2,'0')).join('')
  const doc=document.implementation.createHTMLDocument('')
  doc.documentElement.innerHTML=new TextDecoder('utf-8',{fatal:true}).decode(bytes)
  const title=doc.title.trim()
  const description=doc.querySelector('meta[name="description" i]')?.content?.trim()
  if(!title||!description||doc.querySelectorAll('title').length!==1||doc.querySelectorAll('meta[name="description" i]').length!==1||
     title!==state.seo_fields.title||description!==state.seo_fields.description)throw Error('The exported page title or description differs from the approved SEO fields.')
  doc.querySelectorAll('script,iframe,object,embed,base,link,meta[http-equiv],noscript,portal,frame,frameset').forEach(node=>node.remove())
  const html='<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; img-src data:; font-src data:; form-action \'none\'; base-uri \'none\'">'+doc.documentElement.outerHTML
  const captures=[]
  for(const width of [1440,390]){
    const frame=document.createElement('iframe')
    frame.setAttribute('sandbox','allow-same-origin')
    frame.setAttribute('aria-hidden','true')
    frame.style.cssText='position:fixed;left:-5000px;top:0;border:none;pointer-events:none;max-width:none;height:900px;width:'+width+'px'
    try{
      await new Promise((resolve,reject)=>{
        const timeout=setTimeout(()=>reject(Error('Staging inspection timed out.')),7000)
        frame.onload=()=>{clearTimeout(timeout);resolve()}
        frame.srcdoc=html
        document.body.appendChild(frame)
      })
      const page=frame.contentDocument
      await page.fonts.ready
      const region=page.querySelector('[data-anka-copy]')||page.querySelector('main')||page.body
      const text=region.innerText.replace(/\s+/g,' ').trim()
      if(!region.getClientRects().length ||!text||text.length>100000)throw Error('Choose an export with visible approved copy inside main or data-anka-copy.')
      if(page.documentElement.scrollWidth>width+1)throw Error('Horizontal overflow at '+width+' px. Adjust the layout and export again.')
      captures.push({text,font:frame.contentWindow.getComputedStyle(region).fontFamily.slice(0,140)})
    }finally{frame.remove()}
  }
  if(captures[0].text!==captures[1].text)throw Error('Desktop and mobile visible copy differ. Check the two layouts.')
  return {html,rendered:captures[0].text,preview:{digest,title,description,post:state.paired.post,source:state.source.id,
    desktop:1440,mobile:390,overflow:false,fonts:captures.map(r=>r.font),links:doc.links.length,forms:doc.forms.length,images:doc.images.length}}
}
