import {useEffect, useMemo, useRef, useState} from 'react'
import {supabase} from '../lib/supabase'
import {verifiedFrameBytes} from '../data/creativeAssembly.js'
import {attachReference, confirmedRequest, localReelSource, originalReader, prepareReference, projectMediaClient} from '../data/projectDesignerMedia.js'
import {groupJobs,labelMedia,matchesPlacement,mediaIndex,planVisuals,visualPrompt} from '../data/workshopVisuals.js'
import ReelStudio from './ReelStudio.jsx'
import ReelAssembly from './ReelAssembly.jsx'
import './projectDesignerWorkshop.css'

const formats = {'16:9':'Landscape · 16:9', '9:16':'Vertical · 9:16', '1:1':'Square · 1:1'}
const money = value => new Intl.NumberFormat('en-US', {style:'currency', currency:'USD', maximumFractionDigits:6}).format(value / 1e6)

export default function ProjectDesignerWorkshop({project, actorId, proposal, consume, assignment}) {
  const [session, setSession] = useState(null)
  const [failed, setFailed] = useState(false)
  const projectId = project.project_id
  useEffect(() => {
    const controller = new AbortController()
    const {signal} = controller
    const invoke = projectMediaClient(supabase, projectId, signal, () => {
      controller.abort()
      setSession(null)
    })
    invoke('list').then(data => {
      if (!signal.aborted && data.enabled === true) setSession({data, invoke, signal})
    }).catch(() => { if (!signal.aborted) setFailed(true) })
    return () => controller.abort()
  }, [projectId, actorId])
  if (failed) return <p role="alert">Could not check Workshop access. Use Refresh to try again.</p>
  if (!session) return <p>Media tools require an active project and Workshop access.</p>
  return <Workshop assignment={assignment} session={session} project={project} actorId={actorId} proposal={proposal} consume={consume}/>
}

function Workshop({session, project, actorId, proposal, consume, assignment}) {
  const {signal, invoke} = session
  const [state, setState] = useState(session.data)
  const [kind, setKind] = useState('image')
  const [aspect, setAspect] = useState('16:9')
  const [prompt, setPrompt] = useState('')
  const [reference, setReference] = useState(null)
  const [consent, setConsent] = useState(false)
  const picker = useRef(null)
  const [quote, setQuote] = useState(null)
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [local, setLocal] = useState([])
  const [studio,showStudio]=useState(false)
  const [studioOpened,initStudio]=useState(false)
  const [editorAspect, setEditorAspect] = useState(null)
  const urls = useRef(new Set())
  const lock = useRef(false)
  const access = useMemo(() => originalReader(invoke), [invoke])
  const [index,setIndex]=useState(null)
  const [indexError,setIndexError]=useState('')
  const [folder,setFolder]=useState('all')
  const [search,setSearch]=useState('')
  const [selected,setSelected]=useState('')
  const [extra,setExtra]=useState('')
  const [custom,setCustom]=useState([])
  const [proposed,setProposed]=useState(null)
  const [direction,setDirection]=useState('')
  const [promptSource,setPromptSource]=useState(null)
  const card=assignment?.card
  const sourceStamp=JSON.stringify([card?.id,assignment?.brand?.version,assignment?.brief?.version,assignment?.stale,assignment?.page?.brief])
  const plan=proposed?.stamp===sourceStamp?proposed.rows:assignment?planVisuals(assignment):[]
  const entries=[...plan,...custom.filter(x=>!plan.some(y=>y.section===x.section))]
  const section=entries.find(x=>x.section===selected)||entries[0]
  const stalePrompt=!!promptSource&&(promptSource.stamp!==sourceStamp||promptSource.section!==section?.section)
  const indexRequest=useRef(0)
  async function refreshIndex(){
    const n=++indexRequest.current
    try{
      const next=await mediaIndex(supabase,project.project_id)
      if(!signal.aborted&&n===indexRequest.current){setIndex(next);setIndexError('')}
    }catch(e){
      if(!signal.aborted&&n===indexRequest.current){setIndex(null);setIndexError(e.message)}
    }
  }
  useEffect(()=>{refreshIndex();return ()=>{indexRequest.current++}},[project.project_id,signal])
  function resetSelection(name){
    setSelected(name);setQuote(null);setConsent(false)
    if(prompt.trim())setPromptSource({stamp:'outdated'})
  }
  function draftVisual(entry,medium,ratio){
    if(prompt.trim()&&!window.confirm('Replace your current prompt with this section prompt?'))return
    choose(medium)
    setSelected(entry.section);setAspect(ratio)
    setPrompt(visualPrompt({...assignment,entry,kind:medium,aspect:ratio,direction}))
    setPromptSource({stamp:sourceStamp,section:entry.section})
    setNotice('Review the scene and any brand guidance before generating.')
  }
  async function styleReference(job,output){
    if(reference&&!window.confirm('Replace the current reference image?'))return
    const {outputs}=await access.read(job)
    const source=outputs.find(o=>o.id===output.id)
    const bytes=await verifiedFrameBytes(source,fetch,signal)
    signal.throwIfAborted()
    await selectReference([new File([bytes],'Workshop reference.'+(source.mime_type==='image/png'?'png':'jpg'),{type:source.mime_type})])
    if(kind==='reel')choose('image')
    setNotice('Reference added. Review it and confirm sharing before generating.')
  }
  async function place(job){
    await labelMedia(supabase,project.project_id,card,section.section,{job:job.id})
    await refreshIndex()
    setNotice('Filed under '+section.section+'.')
  }
  const canCreate = state.can_generate && state.available_kinds?.includes(kind)
  const direct = state.direct_generation === true
  const canPrice = canCreate && !stalePrompt && !assignment?.changed && prompt.trim() && (!reference || consent)
  const jobs = state.jobs.map(job => ({
    ...job,
    outputs: (job.outputs || []).map((output, index) => ({
      ...output, label: (job.prompt || job.kind).slice(0,48) + ' · ' + (index+1),
    })),
  }))
  const groups=groupJobs(jobs,index?.placements||{},card,folder,search)
  useEffect(() => {
    const activeUrls = urls.current
    return () => activeUrls.forEach(url => URL.revokeObjectURL(url))
  }, [])
  useEffect(() => () => { if (reference) URL.revokeObjectURL(reference.preview) }, [reference])
  useEffect(() => {
    if (!quote) return
    const timer = setTimeout(() => {
      setQuote(null)
      setNotice(state.direct_generation ? 'Request expired. Refresh media to check its status.' : 'Price expired. Check the current price before generating.')
    }, Date.parse(quote.expires_at) - Date.now())
    return () => clearTimeout(timer)
  }, [quote, state.direct_generation])

  async function run(action) {
    if (lock.current || signal.aborted) return
    lock.current = true
    setBusy(true)
    setNotice('')
    try { await action() }
    catch (e) { if (!signal.aborted) setNotice(e.message) }
    finally {
      lock.current = false
      if (!signal.aborted) setBusy(false)
    }
  }
  async function reload() {
    setQuote(null)
    const data = await invoke('list')
    if (data.enabled === true && !signal.aborted) {setState(data);await refreshIndex()}
  }
  function removeReference() {
    setQuote(null)
    setConsent(false)
    setReference(null)
    setNotice('')
  }
  async function selectReference(files) {
    removeReference()
    if (files.length !== 1) throw Error('Choose one reference image.')
    const next = await prepareReference(files[0],signal)
    if (signal.aborted) URL.revokeObjectURL(next.preview)
    else setReference(next)
  }
  async function price() {
    if (!canPrice) return
    const selection = {operation_id:crypto.randomUUID(), kind, aspect, prompt:prompt.trim()}
    if (reference) selection.reference = await attachReference(reference, consent, invoke, signal)
    const result = await invoke('quote', selection)
    const next = {selection, cost_microusd:result.cost_microusd, expires_at:result.expires_at}
    confirmedRequest(next, state)
    setQuote(next)
    return next
  }
  async function generate() {
    if (!canPrice || (!direct && !quote)) return
    // Keep the same operation after a lost response. A fresh click after
    // a confirmed job creates a separate draft only after state reloads.
    const current = quote || await price()
    if (!current || signal.aborted) return
    const request = confirmedRequest(current, state)
    if (direct && request.cost_microusd > (kind === 'image' ? 3200 : 375000)) {
      setQuote(null)
      throw Error('This request exceeds the approved rate. No generation was submitted.')
    }
    if(card&&section)await labelMedia(supabase,project.project_id,card,section.section,{operation:request.operation_id})
    const job = await invoke('generate', request)
    if (!job.id) throw Error('Check the latest project status before retrying.')
    removeReference()
    setState(old => ({...old, available_kinds:old.available_kinds.filter(item => item !== request.kind)}))
    setNotice('Request received. Check its status below.')
    await reload()
  }
  async function importFiles(files) {
    if (files.length + local.length > 10) throw Error('Choose up to 10 local files in this tab.')
    for (const file of files) {
      const source = await localReelSource(file, signal)
      const url = source.outputs[0].signed_url
      if (signal.aborted) { URL.revokeObjectURL(url); return }
      urls.current.add(url)
      setLocal(old => [...old, source])
    }
  }
  async function saveReel({requestId, title, frames}) {
    const inventory=frames[0]?.studio?frames[0].sources:frames
    if (inventory.some(frame => !jobs.some(job => job.id === frame.job_id &&
      job.outputs.some(o => o.id === frame.output_id && o.checksum === frame.checksum)))) {
      throw Error('Use only saved project originals in a project version.')
    }
    const receipt = await invoke('save_reel', {request_id:requestId, title, frames})
    if (!receipt.id) throw Error('Save unconfirmed. Retry the same version.')
    const item = {id:receipt.id, title, frames, format:'reel', delay_ms:1000}
    setState(old => ({...old, reels:[item, ...old.reels.filter(x => x.id !== item.id)]}))
  }
  function choose(next, startAspect = '9:16') {
    if (next === 'reel' && !editorAspect) setEditorAspect(startAspect)
    if(promptSource&&kind!==next)setPromptSource({stamp:'outdated'})
    setKind(next)
    setConsent(false)
    setQuote(null)
    setNotice('')
    if (next === 'video' && aspect === '1:1') setAspect('9:16')
  }
  useEffect(()=>{
    if(proposal?.reelPlan||proposal?.reelEdit){choose('reel');initStudio(true);showStudio(true)}
  },[proposal?.id])
  return <section aria-label="Creative Workshop" className="workspace-card designer-workshop">
    <div className="dw-row dw-top">
      <h2>Creative Workshop</h2>
      <span>{project.project_name}</span>
      <button type="button" disabled={busy} onClick={() => run(reload)}>Refresh media</button>
    </div>
    <div className="dw-row dw-modes">
      {['image','video','reel'].map(item => <button type="button" key={item} disabled={busy}
        aria-pressed={kind===item&&!(item==='reel'&&studio)} onClick={() => {if(item==='reel')showStudio(false);choose(item)}}>
        {{image:'Image', video:'Video', reel:'Reel'}[item]}
      </button>)}
    </div>
    <div className="dw-row">
      <button type="button" className="workspace-button" disabled={busy} aria-pressed={kind==='reel'&&studio} onClick={()=>{choose('reel');initStudio(true);showStudio(true)}}>Layer studio</button>
      {kind==='reel'&&<button type="button" disabled={busy} aria-pressed={!studio} onClick={()=>showStudio(false)}>Classic reel</button>}
      {proposal?.reelPlan&&!(kind==='reel'&&studio)&&<strong>Open Layer studio to review {proposal.reelPlan.title}.</strong>}
    </div>
    {studioOpened&&<div hidden={kind!=='reel'||!studio}><ReelStudio scope={[actorId,project.project_id,assignment?.card?.id||'general'].join('/')}
      jobs={[...jobs,...local]} access={access} signal={signal} aspect={editorAspect||'9:16'}
      active={kind==='reel'&&studio} saved={state.reels.filter(item=>item.frames[0]?.studio)}
      onSave={saveReel} revision={assignment?.changed?null:proposal?.reelEdit} plan={assignment?.changed?null:proposal?.reelPlan} consume={consume}
      generate={assignment?.changed?null:text=>{
        if(prompt&&!window.confirm('Replace the current generation prompt?'))return
        choose('video');setPromptSource(null);setPrompt(text)
      }}/></div>}
    {assignment&&section&&!(kind==='reel'&&studio)&&<fieldset className="dw-plan" disabled={busy}>
      <legend>Visual plan</legend>
      <div className="dw-row">
        <strong>{assignment.page?.title||card.title}</strong>
        <span className="dw-muted">{assignment.brand?'Brand v'+assignment.brand.version:assignment.stale?'Brand needs review':'No current brand guide'}</span>
      </div>
      <p className="dw-muted">{assignment.changed?'Reopen this assignment to use the latest brief.':proposed?.stamp===sourceStamp?'From Ask Anka · review each scene before use.':
        'Suggested from the available brief. Choose Plan visuals in Ask Anka for a tailored shot list.'}</p>
      {proposal?.visualPlan&&<div className="tw-suggestion">
        <p>{proposal.visualPlan.map(v=>v.section).join(' · ')}</p>
        <button type="button" disabled={assignment.changed} onClick={()=>{
          setProposed({rows:proposal.visualPlan,stamp:sourceStamp});resetSelection(proposal.visualPlan[0].section);consume()
        }}>Use these {proposal.visualPlan.length} sections</button>
        <button type="button" onClick={consume}>Dismiss</button>
      </div>}
      <div className="dw-sections">{entries.map((entry,i)=>{
        const count=jobs.filter(j=>matchesPlacement(index?.placements[j.id],card)&&index.placements[j.id].section===entry.section&&j.status==='ready').length
        return <button type="button" key={entry.section} aria-pressed={section===entry} onClick={()=>{if(section!==entry)resetSelection(entry.section)}}>
          <small>{String(i+1).padStart(2,'0')} · {entry.kind}{count?' · '+count+' ready':''}</small>
          <span>{entry.section}</span></button>
      })}</div>
      <details><summary>Add a section</summary>
        <div className="dw-row"><input maxLength={90} aria-label="Section name" value={extra} placeholder="Section name" onChange={e=>setExtra(e.target.value)}/>
        <button type="button" disabled={!extra.trim()||entries.length>=24} onClick={()=>{
          const name=extra.trim()
          if(!entries.some(x=>x.section===name))setCustom([...custom,{section:name,body:name,kind:'image'}])
          setExtra('');resetSelection(name)
        }}>Add section</button></div>
      </details>
      {section.body&&<p>{section.body}</p>}
      <label>Shared direction for this series
        <input maxLength={260} value={direction} placeholder="Lighting, palette, location and recurring subjects"
          onChange={e=>{setDirection(e.target.value);if(promptSource)setPromptSource({stamp:'outdated'});setQuote(null)}}/>
      </label>
      <div className="dw-row">
        <button type="button" disabled={assignment.changed} className="dw-primary" onClick={()=>draftVisual(section,section.kind,section.aspect||(assignment.page?'16:9':section.kind==='video'?'9:16':'1:1'))}>Draft suggested prompt</button>
        <button type="button" disabled={assignment.changed} onClick={()=>draftVisual(section,'image','16:9')}>Wide photo</button>
        <button type="button" disabled={assignment.changed} onClick={()=>draftVisual(section,'image','9:16')}>Portrait photo</button>
        <button type="button" disabled={assignment.changed} onClick={()=>draftVisual(section,'video',assignment.page?'16:9':'9:16')}>5-second video</button>
      </div>
      <small>Drafting here uses no media allowance. Review the prompt and remove private details before sharing it with the generation provider.</small>
    </fieldset>}
    {indexError&&<p role="alert">{indexError}</p>}
    {stalePrompt&&<div role="alert">The section, format or brief changed. Draft a fresh prompt or review the current one.
      <button type="button" disabled={busy||assignment?.changed} onClick={()=>{setPromptSource({stamp:sourceStamp,section:section?.section});setConsent(false);setQuote(null)}}>Keep for this section</button>
    </div>}
    {proposal?.target==='media'&&!proposal.reelPlan&&!proposal.reelEdit&&!proposal.visualPlan&&<section className="tw-suggestion">
      <p className="whitespace-pre-wrap">{proposal.text}</p>
      <button type="button" className="workspace-button" disabled={busy||proposal.text.length>2000} onClick={()=>{
        if(prompt&&!window.confirm('Replace the current prompt?'))return
        if(kind==='reel')choose('image')
        setConsent(false);setQuote(null);setPromptSource(null);setPrompt(proposal.text);consume()
      }}>Use as prompt</button>
      <button type="button" className="workspace-button" onClick={consume}>Dismiss</button>
      {proposal.text.length>2000&&<p>Ask for a prompt under 2,000 characters.</p>}
      <p>Check the prompt and any attached reference before generating.</p>
    </section>}
    {kind !== 'reel' && <>
      <p className="dw-muted">{direct
        ? 'Images and 5-second videos share one designer allowance across eligible projects. Monthly allowances reset on the first at midnight New York time. '
        : 'Pilot limit of one image and one 5-second video. '}
        {money(state.remaining_microusd)} available for generation. Refresh for the latest balance.</p>
      <fieldset disabled={busy}>
        <label>{kind === 'image' ? 'Describe your image' : 'Describe your 5-second video'}
          <textarea rows={3} value={prompt} maxLength={2000}
            placeholder="Include the subject, setting, light and visual style."
            onChange={e => {setPrompt(e.target.value); setQuote(null)}}/>
        </label>
        <div className="dw-reference">
          <div className="dw-row">
            <input type="file" ref={picker} accept="image/png,image/jpeg" aria-label="Reference image"
              style={{display:'none'}} onChange={e => {
                const files = Array.from(e.target.files)
                e.target.value = ''
                if (files.length) return run(() => selectReference(files))
              }}/>
            {reference && <>
              <img src={reference.preview} alt="Visual reference preview"/>
              <span>{reference.file.name}</span>
            </>}
            <button type="button" className="dw-attach" onClick={() => picker.current.click()}>
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
                <path d="M21 11 12 20A6 6 0 0 1 3.5 11.5L13 2a4 4 0 0 1 5.7 5.7l-9 9a2 2 0 0 1-2.9-2.8L15 5.7"/>
              </svg>
              {reference ? 'Replace image' : 'Attach image'}
            </button>
            {reference && <button type="button" onClick={removeReference}>Remove image</button>}
          </div>
          <p className="dw-muted">Use one PNG or JPEG up to 5 MB as a visual reference for this {kind}.
            {' '}It stays on this device until you consent and {direct ? 'confirm generation' : 'check the price'}.</p>
          {reference && <label className="dw-consent">
            <input type="checkbox" checked={consent} onChange={e => {
              setConsent(e.target.checked)
              setQuote(null)
            }}/>
            I agree to upload this image to the private project and share it with Higgsfield for this generation.
          </label>}
        </div>
        <div className="dw-row">
          <label>Format <select value={aspect} onChange={e => {setAspect(e.target.value); if(promptSource)setPromptSource({stamp:'outdated'}); setQuote(null)}}>
            {Object.entries(formats).filter(([ratio]) => kind === 'image' || ratio !== '1:1')
              .map(([ratio, label]) => <option key={ratio} value={ratio}>{label}</option>)}
          </select></label>
          {direct ? <button type="button" className="dw-primary" disabled={!canPrice} onClick={() => run(generate)}>
            Confirm and generate {kind === 'video' ? '5-second video' : 'image'}
          </button> : quote ? <button type="button" className="dw-primary" onClick={() => run(generate)}>
            Confirm and generate {kind} for {money(quote.cost_microusd)}
          </button> : <button type="button" className="dw-primary" disabled={!canPrice}
            onClick={() => run(price)}>Check price</button>}
        </div>
      </fieldset>
      {!canCreate && <p>New {kind} generation is unavailable. You can draft your prompt, preview a reference or edit local files for free.</p>}
    </>}
    <div hidden={kind !== 'image'}><LocalImageEditor/></div>
    {kind === 'video' && <div className="dw-photo">
      <button type="button" disabled={busy} onClick={() => {showStudio(false);choose('reel','16:9')}}>Edit a local video</button>
      <p className="dw-muted">Use the Reel editor to trim, crop, caption and download a clip. Choose Landscape 16:9 for your website.</p>
    </div>}
    {busy && <p role="status">Working…</p>}
    {notice && <p role="status">{notice}</p>}
    <div hidden={kind !== 'reel'||studio}>
      <label>Local reel files
        <input type="file" multiple disabled={busy} accept="image/png,image/jpeg,video/mp4,video/quicktime"
          onChange={e => {
            const files = Array.from(e.target.files)
            e.target.value = ''
            run(() => importFiles(files))
          }}/>
      </label>
      <p className="dw-muted">PNG, JPG, MP4 or MOV, up to 30 MB each. Local files stay in this tab. Download your reel before leaving.</p>
      {local.length > 0 && <p>{local.length} local files ready in Add reel original.</p>}
      {editorAspect && <ReelAssembly jobs={[...jobs,...local]} access={access} signal={signal} saved={state.reels.filter(item=>!item.frames[0]?.studio)}
        defaultAspect={editorAspect} projectOnly
        onSave={saveReel} recoveryKey={'designer:' + actorId + ':' + project.project_id}/>}
    </div>
    {jobs.length > 0 && <section aria-label="Project media">
      <h3>Project media · {jobs.length}</h3>
      <div className="dw-row">
        <select aria-label="Media collection" value={folder} onChange={e=>setFolder(e.target.value)}>
          <option value="all">All project media</option>
          {card&&<option value="current">This assignment</option>}
          <option value="loose">Unfiled</option>
        </select>
        <input aria-label="Search project media" value={search} placeholder="Page, section or prompt" onChange={e=>setSearch(e.target.value)}/>
      </div>
      {!groups.length&&<p>No matching media.</p>}
      {groups.map(group=><section key={group.key}>
      <h4>{group.label?group.label.title+' / '+group.label.section:'Unfiled'}</h4>
      <div className="dw-grid">
        {group.jobs.map(job => <article key={job.id}>
          {card&&section&&index&&(!matchesPlacement(group.label,card)||group.label.section!==section.section)&&
            <button type="button" disabled={busy||assignment.changed} onClick={()=>run(()=>place(job))}>File under {card.title} / {section.section}</button>}
          <strong>{job.kind === 'video' ? 'Video' : 'Image'} · {job.aspect}</strong>
          <p>{job.prompt}</p>
          {job.status === 'ready' ? job.outputs.map(output =>
            <div key={output.id}>
              <Original job={job} output={output} access={access} signal={signal}/>
              {job.kind==='image'&&output.byte_length<=5*1024*1024&&<button type="button" disabled={busy} onClick={()=>run(()=>styleReference(job,output))}>Use as visual reference</button>}
            </div>) :
            <div className="dw-row"><span>{job.status.replaceAll('_',' ')}</span>
              {!['failed','rejected','cancelled'].includes(job.status) &&
                <button type="button" disabled={busy} onClick={() => run(async () => {
                  await invoke('refresh', {job_id:job.id})
                  await reload()
                })}>Check status</button>}
            </div>}
        </article>)}
      </div>
      </section>)}
    </section>}
  </section>
}

function LocalImageEditor() {
  const canvas = useRef(null)
  const [file, setFile] = useState(null)
  const [bitmap, setBitmap] = useState(null)
  const [aspect, setAspect] = useState('16:9')
  const [caption, setCaption] = useState('')
  const [error, setError] = useState('')
  useEffect(() => {
    if (!file) return
    let active = true
    let decoded
    createImageBitmap(file).then(image => {
      if (!active) return image.close()
      decoded = image
      setBitmap(image)
    }).catch(() => { if (active) setError('This image could not be opened.') })
    return () => { active = false; decoded?.close() }
  }, [file])
  useEffect(() => {
    if (!bitmap) return
    const output = canvas.current
    const [width, height] = {'16:9':[1920,1080], '9:16':[1080,1920], '1:1':[1080,1080]}[aspect]
    output.width = width
    output.height = height
    const ctx = output.getContext('2d')
    const scale = Math.max(width / bitmap.width, height / bitmap.height)
    const w = bitmap.width * scale, h = bitmap.height * scale
    ctx.drawImage(bitmap, (width-w)/2, (height-h)/2, w, h)
    if (caption.trim()) {
      const shade = ctx.createLinearGradient(0, height*.68, 0, height)
      shade.addColorStop(0, 'transparent')
      shade.addColorStop(1, 'rgba(0,0,0,.85)')
      ctx.fillStyle = shade
      ctx.fillRect(0, height*.68, width, height*.32)
      ctx.font = 'bold 64px sans-serif'
      ctx.fillStyle = 'white'
      ctx.fillText(caption.trim(), width*.055, height*.92, width*.89)
    }
  }, [aspect, bitmap, caption])
  function download() {
    const link = document.createElement('a')
    link.download = 'design-' + aspect.replace(':','x') + '.png'
    link.href = canvas.current.toDataURL('image/png')
    link.click()
  }
  return <details className="dw-photo">
    <summary>Crop and caption a local image</summary>
    <p className="dw-muted">Edit a PNG or JPEG on this device. The centre crop and text are saved in your download.</p>
    <label>Choose photo<input type="file" accept="image/png,image/jpeg" onChange={e => {
      const photo = e.target.files[0]
      if (!photo) return
      e.target.value = ''
      setBitmap(null)
      setFile(null)
      setError('')
      if (!['image/png','image/jpeg'].includes(photo.type) || photo.size > 30*1024*1024) {
        setError('Choose a PNG or JPEG up to 30 MB.')
      } else setFile(photo)
    }}/></label>
    {error && <p role="alert">{error}</p>}
    {bitmap && <>
      <canvas ref={canvas} aria-label="Local crop preview"/>
      <div className="dw-row">
        <label>Crop <select value={aspect} onChange={e => setAspect(e.target.value)}>
          {Object.entries(formats).map(([ratio,label]) => <option key={ratio} value={ratio}>{label}</option>)}
        </select></label>
        <label>Caption <input value={caption} maxLength={48} onChange={e => setCaption(e.target.value)}/></label>
        <button type="button" onClick={download}>Download PNG</button>
      </div>
    </>}
  </details>
}

function Original({job, output, access, signal}) {
  const [url,setUrl] = useState('')
  const [error,setError] = useState('')
  const [busy,setBusy] = useState(false)
  useEffect(() => () => { if (url) URL.revokeObjectURL(url) }, [url])
  async function open() {
    setBusy(true)
    setError('')
    try {
      const {outputs} = await access.read(job)
      const source = outputs.find(item => item.id === output.id)
      const bytes = await verifiedFrameBytes(source, fetch, signal)
      if (!signal.aborted) setUrl(URL.createObjectURL(new Blob([bytes], {type:output.mime_type})))
    } catch (e) { if (!signal.aborted) setError(e.message) }
    finally { if (!signal.aborted) setBusy(false) }
  }
  const extension = {'image/png':'png','image/jpeg':'jpg','video/mp4':'mp4','video/quicktime':'mov'}[output.mime_type]
  return <div>
    {url ? <>
      {job.kind === 'image' ? <img src={url} alt={job.prompt}/> : <video src={url} controls playsInline/>}
      <a href={url} download={'original-' + job.id + '.' + extension}>Download original</a>
    </> : <button type="button" disabled={busy} onClick={open}>{busy ? 'Loading…' : 'Preview original'}</button>}
    {error && <p role="alert">{error}</p>}
  </div>
}
