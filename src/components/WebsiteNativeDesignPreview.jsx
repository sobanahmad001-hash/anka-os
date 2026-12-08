import {useEffect,useRef,useState} from 'react'

const escapeText = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]))
const px = (value, fallback = 0) => Number.isFinite(value) ? Math.max(0, Math.min(2048, value)) : fallback
const color = value => /^#[\da-f]{6}$/i.test(value) ? value : '#333333'
const fonts = {Georgia:'Georgia,serif',Inter:'Inter,Arial,sans-serif',Arial:'Arial,sans-serif','Libre Baskerville':'"Libre Baskerville",Georgia,serif','DM Sans':'"DM Sans",Arial,sans-serif'}
const weight = value => [400,500,600,700].includes(value) ? value : 400

function actionMarkup(action, style, sectionKeys) {
  if (!action) return ''
  const label = escapeText(action.label)
  if (action.path?.startsWith('#') && sectionKeys.has(action.path.slice(1))) {
    return `<a class="${style}" href="${escapeText(action.path)}">${label}</a>`
  }
  return `<span class="${style}" title="${escapeText(action.path)}">${label}</span>`
}

// Use the same nested opening, screen and ground line as the editable Figma threshold.
function mediaMarkup(asset, images) {
  if (asset?.kind === 'photo_placement') {
    const image=images[asset.key]
    if(image&&typeof image.url==='string'&&image.url.startsWith('blob:')&&image.alt?.trim()){
      return '<figure class="approved-photo"><img alt="'+escapeText(image.alt)+'" src="'+escapeText(image.url)+'"></figure>'
    }
    return '<figure class="photo-placement"><figcaption><strong>Photo placement</strong><p>' + escapeText(asset.description) + '</p><small>'+(image?.approved?'Approved image preview unavailable':'Image pending approval')+'</small></figcaption></figure>'
  }
  if (asset?.kind !== 'threshold_vector') return ''
  const reveals = [0,1,2,3].map(index => {
    const step = 8 * index
    return `M${100+step} 279 V${39+step} H${340-step} V279`
  }).join(' ')
  const screen = [0,1,2,3,4,5,6].map(index => `M${360+14*index} 93 V279`).join(' ')
  return `<svg role="img" aria-label="${escapeText(asset.description)}" viewBox="0 0 500 300" xmlns="http://www.w3.org/2000/svg" style="background:${color(asset.background)}"><path d="${reveals} ${screen} M40 279 H460" fill="none" stroke="${color(asset.foreground)}" stroke-width="${px(asset.stroke_width,1)}"/></svg>`
}

export function buildWebsitePreviewDocument(proposal, mode, images = {}, reducedMotion = false) {
  const {site, tokens, content, layout, media} = proposal
  const mobile = mode === 'mobile'
  const viewport = mobile ? layout.mobile : layout.desktop
  const p = Object.fromEntries(Object.entries(tokens.palette).map(([key,value]) => [key,color(value)]))
  const unit = px(tokens.spacing_unit,8)
  const sections = new Map(content.sections.map(section => [section.key, section]))
  const keys = new Set(sections.keys())
  const navigation = site.navigation.map(link => actionMarkup(link,'nav-link',keys)).join('')
  const markup = layout.sections.map((plan,index) => {
    const section = sections.get(plan.source_key)
    if (!section) return ''
    const view = plan[mobile ? 'mobile' : 'desktop']
    const dark = plan.surface === 'ink'
    const ink = dark ? p.background : p.ink
    const art = mediaMarkup(media.find(asset => asset.key === plan.media_key),images)
    const beside = Boolean(art && !mobile && view.columns > 1 && !['centered','immersive'].includes(plan.effects?.hero))
    const style = `background:${p[plan.surface] || p.background};color:${ink};--muted:${dark?p.surface:p.muted};--button:${dark?p.background:p.accent};--button-ink:${dark?p.ink:p.background};--heading:${px(view.heading_size,32)}px;--body:${px(view.body_size,16)}px;--columns:${Math.max(1,Math.min(px(view.columns,1),section.items.length||1))};padding-block:${px(view.padding_top)}px ${px(view.padding_bottom)}px;text-align:${view.alignment==='center'?'center':'left'}`
    const tag = index === 0 ? 'h1' : 'h2'
    const items = section.items.map(item => plan.component === 'faq'
      ? `<details><summary>${escapeText(item.title)}</summary><p>${escapeText(item.body)}</p></details>`
      : `<article><h3>${escapeText(item.title)}</h3><p>${escapeText(item.body)}</p></article>`).join('')
    const actions = actionMarkup(section.action,'primary',keys)+actionMarkup(section.secondary_action,'secondary',keys)
    const effects=plan.effects||{}; const treatment=[effects.hero==='immersive'?'immersive':' ',effects.sticky&&!mobile?'sticky':' ',effects.hover==='lift'?'hover-lift':' ',effects.reveal?'reveal':' '].join(' ')
    return `<section class="${treatment}" id="${escapeText(section.key)}" style="${style}"><div class="inner${beside?' split':''}"><div>${section.eyebrow?`<p class="eyebrow">${escapeText(section.eyebrow)}</p>`:''}<${tag}>${escapeText(section.heading)}</${tag}>${section.paragraphs.map(text=>`<p>${escapeText(text)}</p>`).join('')}${items?`<div class="items">${items}</div>`:''}${actions?`<div class="actions">${actions}</div>`:''}</div>${art}</div></section>`
  }).join('')
  return `<!doctype html><html lang="${escapeText(site.language)}"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; font-src 'self'; img-src blob:; base-uri 'none'; form-action 'none'"><title>${escapeText(content.title)}</title><style>
  @font-face{font-family:'Libre Baskerville';src:url('/fonts/website-preview/libre-baskerville.ttf') format('truetype');font-weight:400 700;font-display:swap}@font-face{font-family:'DM Sans';src:url('/fonts/website-preview/dm-sans.ttf') format('truetype');font-weight:100 1000;font-display:swap}
  *{box-sizing:border-box}html{color-scheme:light}body{margin:0;background:${p.background};color:${p.ink};font-family:${fonts[tokens.typography.body_family]||fonts.Arial};font-weight:${weight(tokens.typography.body_weight)};line-height:1.45;overflow-wrap:anywhere;--unit:${unit}px;--gap:${unit*3}px}
  .inner{width:calc(100% - ${2*px(viewport.gutter)}px);max-width:${px(viewport.max_content_width,viewport.width)}px;margin-inline:auto}.split{display:grid;grid-template-columns:minmax(0,1.08fr) minmax(0,1fr);gap:var(--gap);align-items:center}
  header .inner{display:flex;flex-direction:${mobile?'column':'row'};align-items:${mobile?'start':'center'};justify-content:space-between;gap:var(--unit);padding-block:${unit*2}px;border-bottom:1px solid ${p.border}}nav,.actions{display:flex;align-items:center;flex-wrap:wrap;gap:${unit*2}px}
  .wordmark,h1,h2,h3,summary{font-family:${fonts[tokens.typography.heading_family]||fonts.Georgia};font-weight:${weight(tokens.typography.heading_weight)}}.wordmark{font-size:${mobile?20:24}px}nav{font-size:${mobile?12:14}px}.nav-link,a{color:inherit}a:focus-visible,summary:focus-visible{outline:3px solid currentColor;outline-offset:3px}
  section{font-size:var(--body)}h1,h2{font-size:var(--heading);line-height:1.14;letter-spacing:-.025em;margin:0 0 ${unit*2}px}h3,summary{font-size:max(18px,1.2em);line-height:1.25;margin:0}
  p{margin:0 0 1em}section p{max-width:72ch}section[style*="text-align:center"] p{margin-inline:auto}section[style*="text-align:center"] .actions{justify-content:center}.eyebrow{font-size:.8em;letter-spacing:.08em;color:var(--muted);margin-bottom:${unit*2}px}
  .items{display:grid;grid-template-columns:repeat(var(--columns),minmax(0,1fr));gap:var(--gap);margin-block:var(--gap)}article,details{border-top:1px solid ${p.border};padding-top:${unit*2}px;text-align:left}article p,details p{margin-top:var(--unit)}summary{cursor:pointer}
  .actions{margin-block-start:var(--gap)}.primary,.secondary{display:inline-block;padding:var(--unit) ${unit*2}px;border-radius:${px(tokens.radius)}px;text-decoration:none}.primary{background:var(--button);color:var(--button-ink)}.secondary{border:1px solid ${p.border}}
  .photo-placement{position:relative;display:grid;align-items:end;aspect-ratio:5/4;padding:var(--gap);margin:0;border:1px solid currentColor}.photo-placement figcaption{max-width:38ch;text-align:start}.photo-placement strong,.photo-placement small{display:block;font-size:.8em}.photo-placement p{margin:.6em 0}.inner:not(.split)>.photo-placement{margin-block-start:var(--gap)}
  .approved-photo{margin:0;aspect-ratio:5/4;overflow:hidden}.approved-photo img{display:block;width:100%;height:100%;object-fit:cover}.inner:not(.split)>.approved-photo{margin-block-start:var(--gap)}
  svg{width:100%;height:auto;display:block}.inner:not(.split)>svg{margin-block-start:var(--gap)}footer{padding-block:var(--gap);background:${p.ink};color:${p.background}}
  .immersive .inner{min-height:70vh;display:flex;flex-direction:column;justify-content:center}.immersive svg,.immersive figure{max-height:48vh;width:100%;object-fit:cover}.sticky{position:sticky;top:0}.hover-lift article{transition:transform .18s ease}.hover-lift article:hover,.hover-lift article:focus-within{transform:translateY(-4px)}.reveal .inner{animation:section-reveal .45s ease-out}@keyframes section-reveal{from{transform:translateY(12px)}to{transform:none}}@media(prefers-reduced-motion:reduce){*,*::before,*::after{animation:none!important;transition:none!important;scroll-behavior:auto!important}.hover-lift article:is(:hover,:focus-within){transform:none}}${reducedMotion?'*,*::before,*::after{animation:none!important;transition:none!important;scroll-behavior:auto!important}.hover-lift article:is(:hover,:focus-within){transform:none}':''}
  </style></head><body><header><div class="inner"><strong class="wordmark">${escapeText(site.title)}</strong><nav>${navigation}</nav></div></header><main>${markup}</main><footer><div class="inner">${escapeText(site.footer)}</div></footer></body></html>`
}

export default function WebsiteNativeDesignPreview({proposal,images={},fixedMode,selectedSection,onSelectSection}) {
  const [mode,setMode] = useState(()=>typeof window!=='undefined'&&window.matchMedia?.('(max-width: 700px)').matches?'mobile':'desktop')
  const [reducedMotion,setReducedMotion] = useState(false)
  const host = useRef(null)
  const frame = useRef(null)
  const [available,setAvailable] = useState(0)
  useEffect(() => {
    const element = host.current
    if (!element) return
    const measure = () => setAvailable(element.clientWidth)
    measure()
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize',measure)
      return () => window.removeEventListener('resize',measure)
    }
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  },[])
  function decorate(){
       const doc=frame.current?.contentDocument
       if(!doc)return
       for(const section of doc.querySelectorAll('main>section')){
        section.style.outline='none'
        if(section.id===selectedSection){section.style.outline='3px solid currentColor';section.style.outlineOffset='-3px';section.scrollIntoView({block:'start'})}
        if(onSelectSection){section.tabIndex=0;section.setAttribute('aria-label','Select '+section.id);section.onclick=e=>{e.preventDefault();onSelectSection(section.id)};section.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();onSelectSection(section.id)}}}
       }
  }
  useEffect(()=>{decorate()})
  const viewMode = fixedMode || mode
  const width = proposal.layout[viewMode].width
  const scale = available ? Math.min(1,available/width) : 1
  return <section aria-label="Saved page design preview" className="min-w-0 space-y-2">
    <div role="group" aria-label="Preview size" className="flex flex-wrap gap-2">
      {!fixedMode&&['desktop','mobile'].map(view => <button key={view} type="button" className="workspace-button" aria-pressed={mode===view} onClick={()=>setMode(view)}>{view==='desktop'?'Desktop':'Mobile'} · {proposal.layout[view].width}px</button>)}
    <label><input type="checkbox" checked={reducedMotion} onChange={e=>setReducedMotion(e.target.checked)}/> Reduced motion</label></div>
    <div ref={host} style={{width:'100%',height:580,maxHeight:'80vh',overflow:'hidden'}}>
      <iframe ref={frame} key={viewMode} title={`${viewMode==='desktop'?'Desktop':'Mobile'} design preview: ${proposal.content.title}`} sandbox="allow-same-origin" srcDoc={buildWebsitePreviewDocument(proposal,viewMode,images,reducedMotion)} onLoad={event=>{
       decorate()
      }} style={{display:'block',width,maxWidth:'none',height:`min(${580/scale}px,${80/scale}vh)`,transform:`scale(${scale})`,transformOrigin:'top left',border:0}}/>
    </div>
  </section>
}

