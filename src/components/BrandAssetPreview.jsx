import {useEffect, useState} from 'react'
import {supabase} from '../lib/supabase.js'

export default function BrandAssetPreview({project, file}) {
  const [url, setUrl] = useState('')
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const path = file.storage_path
  const bucket = file.storage_bucket
  const withinProject = path?.startsWith(project.id + '/')
  const eligible = /\.(jpe?g|png|webp|gif)$/i.test(file.file_name)
    && withinProject
    && (bucket === 'work-card-files' || (bucket === 'sphere-deliverables' && path.startsWith(project.id + '/supplied-brand/')))
  useEffect(() => {
    let active = true
    setUrl('')
    setFailed(false)
    if (eligible) {
      supabase.storage.from(bucket).createSignedUrl(path, 60)
        .then(({data, error}) => {
          if (!active) return
          if (error || !data?.signedUrl) setFailed(true)
          else setUrl(data.signedUrl)
        }).catch(() => { if (active) setFailed(true) })
    }
    return () => { active = false }
  }, [eligible, bucket, path, project.organization_id, attempt])
  if (!eligible) return null
  if (failed) return <button type="button" onClick={() => setAttempt(value => value + 1)}>Retry image preview</button>
  return url ? <img src={url} alt={file.file_name} onError={() => setFailed(true)}
    style={{display:'block', width:'100%', maxWidth:'48rem', height:'auto', maxHeight:'70vh', objectFit:'contain', objectPosition:'left center'}}/> : null
}

export function PipelineBrandPreviews({project, workItemId}) {
  const [assets, setAssets] = useState([])
  const [error, setError] = useState(false)
  useEffect(() => {
    let active = true
    async function load() {
      const scoped = (table, fields) => supabase.from(table).select(fields)
        .eq('organization_id', project.organization_id).eq('project_id', project.id)
      const card = await scoped('brand_deliverable_cards', 'brand_kind').eq('work_item_id', workItemId).maybeSingle()
      if (card.error) throw card.error
      if (!card.data || !active) return
      const links = await scoped('brand_asset_uses', 'brand_supplied_assets!inner(file_id,owner_statement,files!inner(file_name,storage_bucket,storage_path,archived_at))')
        .eq('brand_kind', card.data.brand_kind)
        .is('brand_supplied_assets.files.archived_at', null)
      if (links.error) throw links.error
      if (active) setAssets(links.data.map(link => link.brand_supplied_assets))
    }
    load().catch(() => { if (active) setError(true) })
    return () => { active = false }
  }, [project.id, project.organization_id, workItemId])
  if (error) return <p>Linked branding previews could not be loaded.</p>
  return assets.map(asset => <figure key={asset.file_id}>
    <BrandAssetPreview project={project} file={asset.files}/>
    <figcaption>{asset.files.file_name} · {asset.owner_statement}</figcaption>
  </figure>)
}

export function CardReviewImages({project, workItemId, revision}) {
  const [images, setImages] = useState([])
  const [error, setError] = useState(false)
  useEffect(() => {
    const abort = new AbortController()
    setImages([])
    setError(false)
    supabase.rpc('list_work_card_assets', {
      p_org: project.organization_id, p_project: project.id,
      p_card_kind: 'engagement_work_item', p_card_id: workItemId, p_search: '', p_offset: 0,
    }).abortSignal(abort.signal).then(({data, error}) => {
      if (abort.signal.aborted) return
      if (error) {setError(true); return}
      setImages(data.attached.filter(a => a.kind === 'file' && a.bucket === 'work-card-files' && /\.(png|jpe?g|webp|gif)$/i.test(a.label)))
    })
    return () => abort.abort()
  }, [project.id, project.organization_id, workItemId, revision])
  if (error) return <p role="status">Review images could not be loaded. Open Card assets to retry.</p>
  if (!images.length) return null
  return <section aria-label="Artwork for review"><h3>Artwork for review</h3>
    <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(100%, 18rem),1fr))',gap:'1rem'}}>
      {images.map(a => <figure key={a.id}><BrandAssetPreview project={project} file={{file_name:a.label,storage_bucket:a.bucket,storage_path:a.path}}/><figcaption>{a.label}</figcaption></figure>)}
    </div></section>
}
