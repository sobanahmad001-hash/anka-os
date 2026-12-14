import {useState} from 'react'

function frameUrls(file, version, node) {
  if (!/^[A-Za-z0-9]{1,128}$/.test(file || '') || !/^[A-Za-z0-9_-]{1,128}$/.test(version || '') || !/^\d+:\d+$/.test(node || '')) return null
  const frame = node.replace(':', '-')
  const source = new URL(`/proto/${file}`, 'https://www.figma.com')
  source.searchParams.set('node-id', frame)
  source.searchParams.set('starting-point-node-id', node)
  source.searchParams.set('version-id', version)
  source.searchParams.set('scaling', 'scale-down-width')
  const embed = new URL(source.pathname + source.search, 'https://embed.figma.com')
  embed.searchParams.set('embed-host', 'anka-os')
  return {source: source.href, embed: embed.href}
}

export default function FigmaOriginalFrames({pageTitle, fileKey, version, desktop, mobile, workCardHref}) {
  const [open, setOpen] = useState(false)
  const [preferred, setPreferred] = useState('Desktop')
  const frames = {Desktop: frameUrls(fileKey, version, desktop), Mobile: frameUrls(fileKey, version, mobile)}
  if (!frames.Desktop && !frames.Mobile) return null
  const mode = frames[preferred] ? preferred : frames.Desktop ? 'Desktop' : 'Mobile'
  const current = frames[mode]
  return <section aria-label={`${pageTitle} original Figma design`} className="min-w-0 space-y-2">
    <button type="button" className="workspace-button" aria-expanded={open} onClick={() => setOpen(value => !value)}>
      {open ? 'Hide original Figma design' : 'View original Figma design'}
    </button>
    {open && <div className="min-w-0 space-y-2">
      <div role="group" aria-label="Original Figma frame" className="flex flex-wrap gap-2">
        {Object.keys(frames).filter(key => frames[key]).map(key => <button type="button" key={key}
          className="workspace-button" aria-pressed={mode === key} onClick={() => setPreferred(key)}>{key}</button>)}
      </div>
      <iframe key={current.embed} title={`${pageTitle} · original ${mode.toLowerCase()} Figma frame`}
        src={current.embed} loading="lazy" referrerPolicy="strict-origin-when-cross-origin" allowFullScreen
        style={{display:'block', width:'100%', height:'min(70vh, 640px)', minHeight:240, border:0}} />
      <p className="text-sm">Figma version {version} · <a href={current.source} target="_blank" rel="noreferrer">Open this frame in Figma</a></p>
      {workCardHref && <p className="text-sm"><a href={workCardHref}>View saved files on this page’s Work card</a></p>}
    </div>}
  </section>
}
