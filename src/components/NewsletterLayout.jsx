import { useEffect, useRef, useState } from 'react'
import { layoutError, newsletterDefaults, newsletterHTML } from '../data/newsletterPreview.js'
import './newsletterLayout.css'

const sample='Your approved Project Work copy will appear here.\n\nUse this sample to check spacing, colors and your call to action on both screens.'
const fields=[
  ['brand','Brand name',100],['color','Brand color',7],
  ['headline','Headline',160],['preheader','Inbox preview text (optional)',160],
  ['button','Button label (optional)',50],['url','Button link (https://)',2048]
]

export default function NewsletterLayout({data,title,busy,save,children}){
  const saved=data.layout
  const initial=saved?.format||'plain'
  const [format,select]=useState(initial)
  const [size,resize]=useState('Desktop')
  const [design,change]=useState(()=>saved?.design||newsletterDefaults(data.project_name,title))
  const html=format==='html'
  const stage=useRef(null)
  const [space,measure]=useState(600)
  const width=size==='Phone'?360:600
  const scale=Math.min(1,space/width)
  const error=layoutError(design)
  const locked=data.campaign&&!['draft','blocked','cancelled'].includes(data.campaign.state)
  useEffect(()=>{
    if(!html||!stage.current||typeof ResizeObserver==='undefined')return
    const observer=new ResizeObserver(([entry])=>{
      if(entry.contentRect.width>0)measure(Math.floor(entry.contentRect.width))
    })
    observer.observe(stage.current)
    return ()=>observer.disconnect()
  },[html,locked])
  // Older deployments and previously released campaigns keep their exact controls.
  if(!data.project_name||(locked&&initial==='plain'))return children
  const ready=data.html_supported&&html&&initial==='html'&&data.version&&data.copy&&!error&&
    saved.version===data.version&&fields.every(([key])=>design[key]===saved.design[key])
  const update=()=>save('layout',{format,layout_revision:saved?.revision||0,...(html?{design}:{})})
  const previewCopy=data.version&&data.copy?data.copy:sample
  const stale=initial==='html'&&saved.version!==(data.version||null)
  return <>
    <div className="newsletter-layout">
      <div className="newsletter-tools" role="group" aria-label="Email format">
        {['plain','html'].map(value=><button type="button" className="workspace-button" key={value}
          aria-pressed={value===format} disabled={busy||!!locked} onClick={()=>select(value)}>
          {value==='html'?'Branded HTML':'Plain text'}
        </button>)}
        {saved&&<small>Saved format · {initial==='html'?'HTML preview':'Plain text'} · v{saved.revision}</small>}
      </div>
      {html&&<>
        <p>{ready?'Campaign approval covers this layout and the approved copy.':'Preview only. Save the layout against the latest approved copy to prepare a release.'}</p>
        {data.campaign&&!locked&&<p>After a change, save a new campaign draft for review.</p>}
        {stale&&<p role="alert">The approved copy changed. Review this preview and save a new layout revision.</p>}
        <div className="newsletter-fields">
          {fields.map(([key,label,max])=><label key={key}>{label}
            <input value={design[key]} type={key==='color'?'color':key==='url'?'url':'text'} maxLength={max}
              disabled={busy||!!locked} onChange={e=>change({...design,[key]:e.target.value})}/>
          </label>)}
        </div>
        <div className="newsletter-tools" role="group" aria-label="Preview size">
          {['Phone','Desktop'].map(value=><button type="button" key={value} className="workspace-button"
            aria-pressed={value===size} onClick={()=>resize(value)}>{value}</button>)}
          <small>{width} px · {data.version&&data.copy?'Approved copy':'Sample copy only'}</small>
        </div>
        {design.preheader&&<p className="newsletter-preheader">Inbox preview · {design.preheader}</p>}
        <div className="newsletter-stage" ref={stage}>
          <iframe sandbox="" referrerPolicy="no-referrer" title={size+' newsletter preview'}
            width={width} height={Math.ceil(540/scale)} style={{zoom:scale}}
            srcDoc={newsletterHTML(design,previewCopy).replace(' href="',' data-preview-link="')}/>
        </div>
        {!data.version&&<p>Approve copy on the work card to replace this sample. Sample text is never saved.</p>}
        {error&&<p role="alert">{error}</p>}
        <button type="button" className="workspace-button workspace-button-primary" disabled={busy||!!locked||Boolean(error)}
          onClick={update}>Save newsletter layout</button>
      </>}
      {!html&&initial==='html'&&<>
        <p>Switching back restores the plain-text controls. The previous design stays in the layout history.</p>
        <button type="button" className="workspace-button" disabled={busy} onClick={update}>Restore plain text</button>
      </>}
    </div>
    {(locked||ready||(!html&&initial==='plain'))&&children}
  </>
}
