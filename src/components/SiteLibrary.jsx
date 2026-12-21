import {useEffect,useRef,useState} from 'react'
import {zipSync,strToU8} from 'fflate'
import {supabase} from '../lib/supabase.js'
import {implementationBrief,layoutCandidates,layoutBatch,families,themeDefaults,layoutDefaults,impact,sitePreview,mediaVersions} from '../data/siteLibrary.js'
import plugin from '../../wordpress/anka-site-library/anka-site-library.php?raw'

const btn='workspace-button'
const field='block mt-1 w-full p-2 border rounded-lg bg-transparent'
const panel='workspace-card my-3 p-4 space-y-3'
function save(name,data,type='application/zip'){
  const url=URL.createObjectURL(new Blob([data],{type}))
  const a=document.createElement('a')
  a.href=url;a.download=name;a.click()
  setTimeout(()=>URL.revokeObjectURL(url),30000)
}
function Choice({title,value,change,options}){
  return <label>{title}<select className={field} value={value} onChange={e=>change(e.target.value)}>
    {options.map(option=><option key={option} value={option}>{option.charAt(0).toUpperCase()+option.slice(1)}</option>)}
  </select></label>
}
function Pattern({family,page,data,scope,run}){
  const versions=data.layouts.filter(l=>l.target===page.target&&l.family===family)
  const current=versions[0]
  const isTheme=family==='theme'
  const [settings,set]=useState(current?.settings||(isTheme?themeDefaults:layoutDefaults))
  const sections=settings.sections?.split(',')||[]
  function changeSections(next){
    const updated={...settings,sections:next.join(',')}
    if(!next.length)delete updated.sections
    set(updated)
  }
  const affected=impact(data.pages,page.target,family)
  const base={...scope,family,previous:current?.id??null,affected:affected.map(p=>p.id),confirmed:true}
  const text=(key,title,limit,type='text')=><label>{title}<input className={field} type={type} maxLength={limit} value={settings[key]||''} onChange={e=>set({...settings,[key]:e.target.value})}/></label>
  const pick=(key,title,options)=><Choice title={title} options={options} value={settings[key]} change={value=>set({...settings,[key]:value})}/>
  const theme=isTheme?settings:data.layouts.find(l=>l.target===page.target&&l.family==='theme')?.settings||themeDefaults
  function commit(earlier){
    const title=earlier?'Restore v'+earlier.revision+' as a new revision':'Approve this '+family+' pattern'
    if(window.confirm(title+' for '+page.destination+'? '+affected.length+' linked pages will need fresh review. No live edits.'))
      run(earlier?'rollback':'approve',{...base,...(earlier?{restore:earlier.id}:{settings})})
  }
  return <div className={panel}>
    <strong>{isTheme?'Shared site components':'Page layout'} · {current?'Approved v'+current.revision:'First revision'}</strong>
    <p>Use a page with approved staging QA as the design reference. Set the reusable elements below. Figma artwork stays in the original design.</p>
    <div className="grid sm:grid-cols-2 gap-3">
      {isTheme?<>{text('brand','Header',90)}{text('footer','Footer',240)}{text('accent','Accent',7,'color')}{text('nav','CTA path on this site',160)}{pick('font','Typography',['sans','serif'])}</>:
        <>{pick('width','Reading width',['narrow','wide'])}{pick('style','Header',['plain','banner'])}{pick('align','Header alignment',['left','center'])}</>}
    </div>
    {!isTheme&&<div className="space-y-2">
      <strong>Reusable sections</strong>
      <p>Each blank line starts the next section in the page’s own approved copy. Extra sections stay plain.</p>
      {sections.map((style,i)=><div className="flex gap-2 items-end" key={i}>
        <Choice title={'Section '+(i+1)} options={['plain','inset','accent']} value={style} change={v=>changeSections(sections.map((s,j)=>j===i?v:s))}/>
        <button type="button" className={btn} onClick={()=>changeSections(sections.filter((_,j)=>j!==i))}>Remove section {i+1}</button>
      </div>)}
      <button type="button" className={btn} disabled={sections.length>=12} onClick={()=>changeSections([...sections,'plain'])}>Add section style</button>
    </div>}
    <iframe title="Sample layout" sandbox="" className="border rounded-lg w-full h-56"
      srcDoc={sitePreview({theme,layout:isTheme?layoutDefaults:settings,title:page.title,body:Array.from({length:Math.max(2,sections.length)},(_,i)=>'Sample section '+(i+1)+' · Page content').join('\n\n'),cta:'Open link',destination:page.destination})}/>
    <p><strong>Change impact · {affected.length} pages</strong></p>
    {affected.length>0&&<ul className="max-h-40 overflow-auto">{affected.map(a=><li key={a.id}>{a.title} · {a.path}</li>)}</ul>}
    {!page.source?.approval&&<p>Choose a page with a recorded staging approval to create a new pattern.</p>}
    <button type="button" className={btn} disabled={!page.source?.approval||!page.source?.qa} onClick={()=>commit()}>Approve {family} pattern</button>
    {versions.length>1&&<details><summary>Earlier approved versions</summary>
      {versions.slice(1).map(v=><div key={v.id} className="my-2 space-y-1"><p>v{v.revision} · {new Date(v.created).toLocaleDateString()} · {Object.values(v.settings).join(' / ')}</p>
        <button className={btn} type="button" onClick={()=>commit(v)}>Restore v{v.revision}</button></div>)}
    </details>}
  </div>
}
function Reuse({pages,theme,layout,bindBatch}){
  const [ids,select]=useState([])
  const eligible=layoutCandidates(pages,theme,layout)
  if(!eligible.length)return null
  return <details>
    <summary>Reuse this pattern across pages · {eligible.length} eligible</summary>
    <p>Choose up to 30 approved pages on this site. Each keeps its own copy and previously bound image. Pages using another family require individual review.</p>
    <button type="button" className={btn} onClick={()=>select(ids.length?[]:eligible.slice(0,30).map(p=>p.id))}>{ids.length?'Clear selection':'Select first '+Math.min(30,eligible.length)}</button>
    <div className="max-h-60 overflow-auto my-2">{eligible.map(p=><label key={p.id} className="block">
      <input type="checkbox" checked={ids.includes(p.id)} disabled={ids.length>=30&&!ids.includes(p.id)}
        onChange={e=>select(e.target.checked?[...ids,p.id]:ids.filter(id=>id!==p.id))}/> {p.title} · {p.path} {p.bound?'· Replace binding v'+p.bound.revision:'· New binding'}
    </label>)}</div>
    <button type="button" className={btn} disabled={!ids.length} onClick={()=>{
      const selected=eligible.filter(p=>ids.includes(p.id))
      if(window.confirm('Apply '+layout.family+' v'+layout.revision+' and theme v'+theme.revision+' to '+ids.length+' pages? Each requires fresh QA. No WordPress edits.\n'+selected.map(p=>p.path).join('\n')))
        bindBatch(layoutBatch(pages,ids,theme,layout))
    }}>Apply to {ids.length} selected pages</button>
  </details>
}
function Binding({page,scope,data,run,bindBatch}){
  const [family,choose]=useState(page.bound?.family||'service')
  const [options,edit]=useState(page.bound?.options||{})
  const [original,pick]=useState(page.bound?.original||'')
  const site=data.layouts.filter(l=>l.target===page.target)
  const layout=site.find(l=>l.family===family),theme=site.find(l=>l.family==='theme')
  function control(key,title){
    return <label>{title}<input className={field} value={options[key]||''} placeholder={key==='author'?'3':'2,7'} onChange={e=>edit({...options,[key]:e.target.value.replace(/\s/g,'')})}/></label>
  }
  return <div className={panel}>
    <Choice title="Use an approved family" options={families.slice(1)} value={family} change={choose}/>
    {theme&&layout?<p>Theme v{theme.revision} · {family} v{layout.revision}</p>:<p>Approve the shared theme and this family under Patterns first.</p>}
    {family==='article'&&control('author','WordPress author ID')}
    {['article','archive'].includes(family)&&control('categories','WordPress category IDs')}
    {family==='article'&&control('tags','Tag IDs (optional)')}
    <label className="block">Approved original image
      <select className={field} value={original} onChange={e=>pick(e.target.value)}>
        <option value="">No image</option>
        {data.media.map(m=><option value={m.id} key={m.id}>{m.name} · {m.digest.slice(0,10)}</option>)}
      </select>
    </label>
    <button className={btn+' workspace-button-primary'} type="button" disabled={!theme||!layout}
      onClick={()=>run('bind',{...scope,previous:page.bound?.id??null,copy:page.copy,theme:theme.id,layout:layout.id,family,original:original||null,
        options:family==='article'?options:family==='archive'?{categories:options.categories}:{}})}>
      {page.bound?.theme===theme?.id&&page.bound?.layout===layout?.id?'Reuse layout with current copy':'Bind current copy and layout'}
    </button>
    <small className="block">Saving a binding requires fresh page QA. Other pages keep their versions.</small>
    {layout&&theme&&<Reuse key={layout.id+theme.id} {...{layout,theme,bindBatch}} pages={data.pages}/>}
  </div>
}
function Outputs({pack}){
  const [error,fail]=useState('')
  const html=sitePreview(pack)
  const name='anka-'+pack.page
  async function resize(file){
    if(!file)return
    fail('')
    try{save(name+'-media.zip',zipSync(await mediaVersions(file,pack.media),{level:0}))}
    catch(e){fail(e.message)}
  }
  return <div className={panel}>
    <strong>Draft preview · {pack.type} · {pack.family}</strong>
    <iframe title="Bound page preview" sandbox="" className="w-full h-96 border rounded-lg" srcDoc={html}/>
    <small className="block">Preview only. Inspect the actual theme, media, forms, archives and SEO in WordPress staging.</small>
    <div className="flex flex-wrap gap-2">
      <button className={btn} type="button" onClick={()=>save(name+'.html',html,'text/html')}>Save QA preview</button>
      <button className={btn} type="button" onClick={()=>save(name+'.json',JSON.stringify(pack,null,2),'application/json')}>Save WordPress draft package</button>
    </div>
    {pack.media&&<label className="block">Choose the original {pack.media.name} to download a local ZIP with its unchanged bytes and optimized WebP variants.
      <input type="file" className={field} accept={pack.media.mime} onChange={e=>resize(e.target.files[0])}/>
    </label>}
    {error&&<p role="alert">{error}</p>}
  </div>
}
function Library({project,refresh,initialPage=''}){
  const [data,set]=useState(null)
  const [id,select]=useState(initialPage)
  const [mode,tab]=useState('Use layout')
  const [family,choose]=useState('theme')
  const [pack,preview]=useState(null)
  const [status,report]=useState('')
  const [error,fail]=useState('')
  const [busy,spin]=useState(false)
  const attempt=useRef(null),lock=useRef(false)
  const projectId=project.project_id
  const [cycle,reload]=useState(0)
  useEffect(()=>{
    let active=true
    set(null)
    preview(null)
    supabase.rpc('sphere_site_library',{p_project:projectId}).then(({data,error})=>{
      if(!active)return
      if(error||!data?.pages){fail(error?.message||'Library unavailable.');return}
      set(data)
    }).catch(e=>{if(active)fail(e.message)})
    return ()=>{active=false}
  },[projectId,cycle])
  async function run(action,input){
    if(lock.current)return
    lock.current=true
    spin(true);fail('');report('');preview(null)
    try{
      const key=JSON.stringify([projectId,action,input])
      if(attempt.current?.key!==key)attempt.current={key,id:crypto.randomUUID()}
      const {data:result,error}=await supabase.rpc('sphere_site_library',{p_project:projectId,p_action:action,p_input:{...input,request:attempt.current.id}})
      if(error)throw error
      attempt.current=null
      if(action==='package')preview(result)
      else{
        report(action==='bind'?'Page binding saved. Review the new draft.':action==='rollback'?'Earlier settings restored as a new revision.':'Pattern approved. Review affected pages.')
        reload(n=>n+1)
        refresh?.()
      }
    }catch(e){fail(e.message)}finally{spin(false);lock.current=false}
  }
  async function bindBatch(items){
    if(lock.current)return
    lock.current=true
    spin(true);fail('');preview(null)
    let done=0
    try{
      for(const item of items){
        report('Applying pattern · '+(done+1)+' of '+items.length)
        const {error}=await supabase.rpc('sphere_site_library',{p_project:projectId,p_action:'bind',p_input:{...item,request:crypto.randomUUID()}})
        if(error)throw error
        done++
      }
      report(done+' pages linked. Each needs fresh draft review.')
    }catch(e){
      report(done+' of '+items.length+' confirmed. Review the refreshed list before retrying.')
      fail('Stopped at '+data.pages.find(p=>p.id===items[done].page).path+' · '+e.message)
    }finally{
      spin(false);lock.current=false;reload(n=>n+1)
      if(done)refresh?.()
    }
  }
  const page=data?.pages.find(p=>p.id===id)||(!initialPage&&(data?.pages.find(p=>p.approved&&p.target&&!p.blocked)||data?.pages[0]))
  const handoff=implementationBrief(page,data?.layouts||[])
  const scope=page&&{target:page.target,page:page.id,package:page.package}
  return <fieldset className="space-y-3 my-3" disabled={busy}>
    <p>Only private drafts are prepared here. Use the delivery checks for release decisions.</p>
    {status&&<p role="status">{status}</p>}
    {error&&<p role="alert">{error}</p>}
    <button type="button" className={btn} onClick={()=>{fail('');report('');reload(n=>n+1)}}>Reload library</button>
    {!data&&!error&&<p role="status">Opening inventory…</p>}
    {data&&!page&&<p>Add a website page through project planning first.</p>}
    {page&&<>
      {initialPage?<strong>{page.title} · {page.path}</strong>:<label className="block">Website inventory
        <select className={field} value={page.id} onChange={e=>{select(e.target.value);preview(null);fail('');report('')}}>
          {data.pages.map(p=><option value={p.id} key={p.id}>{p.title} · {p.path}{p.bound&&!p.bound.current?' · Update required':''}</option>)}
        </select>
      </label>}
      <p>{page.destination||'No verified destination'} · {page.state}</p>
      {handoff&&<details key={page.id}>
        <summary>Website development handoff</summary>
        <p>{handoff.request}. Keep this file inside the project. Review the contents before sharing.</p>
        <pre className="whitespace-pre-wrap break-words">{JSON.stringify(handoff,null,2)}</pre>
        <button type="button" className={btn} onClick={()=>save('website-handoff.json',JSON.stringify(handoff,null,2),'application/json')}>Download internal brief</button>
      </details>}
      {page.bound&&<p>{page.bound.family} · Binding v{page.bound.revision} · {page.bound.current?'Current':'Rebind after a source change'}</p>}
      {!page.target?<p>Connect and verify this page’s WordPress destination first.</p>:page.blocked||['reconcile','verification'].includes(page.state)?<p>Resolve the hold, pending delivery or client decision first.</p>:!page.approved?<p>Approve copy and any required design for this page first.</p>:<>
        <div className="flex gap-2">
          {['Use layout','Patterns'].map(t=><button type="button" key={t} className={btn} aria-pressed={mode===t} onClick={()=>{tab(t);preview(null)}}>{t}</button>)}
        </div>
        {mode==='Patterns'?<>
          <Choice title="Pattern type" value={family} options={families} change={choose}/>
          <Pattern {...{page,data,family,scope,run}} key={page.id+family}/>
        </>:<>
          <Binding {...{page,data,scope,run,bindBatch}} key={page.id}/>
          {page.bound?.current&&<button className={btn} type="button" onClick={()=>run('package',{...scope,binding:page.bound.id})}>Preview and export bound draft</button>}
          {pack&&<Outputs pack={pack}/>}
        </>}
      </>}
    </>}
    <details><summary>WordPress draft importer</summary>
      <p>An administrator installs or updates this importer to v1.1 for reusable sections, then imports a current JSON package under Tools → Anka Site Library on the exact verified site. Only untouched importer drafts can be updated. Article authors and taxonomy IDs must already exist. Verify SEO fields separately.</p>
      <button type="button" className={btn} onClick={()=>save('anka-site-library.zip',zipSync({'anka-site-library/anka-site-library.php':strToU8(plugin)}))}>Download importer ZIP</button>
    </details>
  </fieldset>
}
export default function SiteLibrary({project,refresh,inline=false,initialPage}){
  const [open,show]=useState(false)
  if(inline)return <Library key={project.project_id+initialPage} {...{project,refresh,initialPage}}/>
  return <details className={panel} onToggle={e=>show(e.currentTarget.open)}>
    <summary>Site library · Layouts and WordPress drafts</summary>
    {open&&<Library key={project.project_id} {...{project,refresh}}/>}
  </details>
}
