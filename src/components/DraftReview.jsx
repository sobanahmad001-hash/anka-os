import {useEffect,useRef,useState} from 'react'
import {supabase} from '../lib/supabase.js'
import {runWidths,safePreview,summary} from '../data/draftReview.js'
import WordPressFrame from './WebsiteWordPressFrame.jsx'

const button='workspace-button'
export default function DraftReview({project,page,links,onReport}){
 const d=page.delivery
 const [busy,setBusy]=useState(false),[notice,say]=useState(''),[error,fail]=useState('')
 const [width,select]=useState(390),[preview,show]=useState(null)
 const active=useRef(null)
 useEffect(()=>()=>active.current?.abort(),[])
 if(!d?.current||!d.draft)return null
 const url=d.draft.origin+'/wp-admin/tools.php?page=anka-flow&draft='+d.draft.post
 const last=d.check?.widths
 async function inspect(){
  if(active.current)return
  const ctl=new AbortController()
  active.current=ctl
  const {signal}=ctl
  async function call(action,extra={}){
   const {data,error}=await supabase.rpc('sphere_delivery',{p_project:project,p_action:action,
    p_input:{page:page.id,package:d.package,source:d.source,...extra}}).abortSignal(signal)
   signal.throwIfAborted()
   if(error||!data)throw Error('Refresh Website delivery and reopen the latest approved design.')
   return data
  }
  setBusy(true);show(null);fail('');say('Opening the exact saved WordPress draft…')
  try{
   const {job}=await call('inspect')
   let result
   for(let i=0;i<28;i++){
    await new Promise(resolve=>setTimeout(resolve,i===0?900:1800))
    signal.throwIfAborted()
    result=await call('inspect_result',{job})
    if(!['reading','waiting'].includes(result.state))break
   }
   if(result.state!=='ready'||result.source!==d.source||result.draft.version!==d.draft.version||
      result.draft.post!==d.draft.post||result.draft.origin!==d.draft.origin)throw Error('The original draft could not be reopened. Check the connection and prepare the latest revision.')
   const html=safePreview(result.html,d.draft.origin)
   const rows=await runWidths(html,signal,w=>say('Checking '+w+' px…'))
   signal.throwIfAborted()
   show({rows,html})
   await call('inspect_report',{job,report:summary(rows)})
   onReport()
   say(rows.some(x=>x.errors.length)?'Layout issues found. Resolve them before approval.':'Six layout checks completed. Compare the designs and verify the installed theme before sign-off.')
  }catch(e){if(!signal.aborted){fail(e.message);say('')}}
  finally{if(!signal.aborted){active.current=null;setBusy(false)}}
 }
 return <section className="sd-review" aria-label="Responsive draft review">
  <strong>WordPress draft #{d.draft.post} · {d.draft.version.slice(0,10)}</strong>
  <p>Check the saved page without editing it. The isolated preview excludes site scripts and external font files. Confirm fonts, forms and the installed theme in WordPress.</p>
  {!preview&&last&&<p>Last browser check (kept for 24 hours) · {new Date(d.check.time).toLocaleString()} · {last.filter(r=>r.issues===0).length}/6 widths clear · {last.reduce((a,r)=>a+r.warnings,0)} warnings</p>}
  <div className="sd-line"><button type="button" className={button} disabled={busy} onClick={inspect}>{busy?'Checking…':'Check six widths in Sphere'}</button>
   <a href={url} target="_blank" rel="noreferrer">Verify in WordPress ↗</a>
  </div>
  {notice&&<p role="status">{notice}</p>}{error&&<p role="alert">{error}</p>}
  {preview&&<>
   <div className="sd-line">{preview.rows.map(r=><button type="button" className={button} key={r.width} aria-pressed={width===r.width} onClick={()=>select(r.width)}>
    {r.width} px · {r.errors.length?r.errors.length+' issues':r.warnings.length?'Review':'Clear'}</button>)}</div>
   {preview.rows.filter(r=>r.width===width).map(r=><div key={width}>
    <p>{r.images} images · Requested fonts · {r.fonts.join(', ')||'No text detected'}</p>
    {r.errors.map(t=><p role="alert" key={t}>{t}</p>)}{r.warnings.map(t=><p key={t}>{t}</p>)}
    <div className="sd-line">{links}</div>
    <WordPressFrame html={preview.html} width={width}/>
   </div>)}
  </>}
 </section>
}
