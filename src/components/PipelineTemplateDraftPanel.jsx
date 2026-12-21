import WorkflowApprovalHistory from './WorkflowApprovalHistory.jsx'
import {serviceStarter} from '../data/servicePlanStarters.js'
import { useState } from 'react'

import { canApprovePipelineTemplateDepartment, canDraftPipelineTemplate, canPublishPipelineTemplate, pipelineVersionDepartments, seedPipelineDraft } from '../data/pipelineTemplateDrafts.js'

const INPUT = 'w-full rounded-xl border border-white/10 bg-black/20 px-3 py-2 text-sm text-white outline-none focus:border-violet-500/60'


export default function PipelineTemplateDraftPanel({ catalog, services, membership, onCreate, onApprove, onPublish, onRefresh, busy, loadError }) {
  const [templateId, setTemplateId] = useState('')
  const [form, setForm] = useState(() => seedPipelineDraft({}, ''))
  const canDraft = canDraftPipelineTemplate(membership)
  const canPublish = canPublishPipelineTemplate(membership)
  const published = new Set((catalog.publications || []).map(row => row.pipeline_template_version_id))
  const templateById = new Map((catalog.templates || []).map(row => [row.id, row]))
  const unavailable = form.serviceIds.filter(id => !services.some(service => service.id === id))

  const starters = services.map(serviceStarter).filter(row => row &&
    !(catalog.templates || []).some(template => template.slug === row.preset.slug))
  const blank = !templateId && !form.slug && !form.name && !form.description && !form.changeSummary && !form.serviceIds.length

  function selectTemplate(id) {
    setTemplateId(id)
    setForm(seedPipelineDraft(catalog, id))
  }

  function toggleService(id) {
    setForm(current => ({
      ...current,
      serviceIds: current.serviceIds.includes(id)
        ? current.serviceIds.filter(value => value !== id)
        : [...current.serviceIds, id],
    }))
  }

  async function submit(event) {
    event.preventDefault()
    const saved = await onCreate({ ...form, pipelineTemplateId: templateId || null })
    if (saved) selectTemplate('')
  }

  return <section className="mt-7 rounded-2xl border border-white/[0.07] bg-[#0e111a]/80 p-5" aria-labelledby="pipeline-drafts-heading">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><h2 id="pipeline-drafts-heading" className="font-semibold">Pipeline presets</h2><p className="mt-1 text-xs text-slate-500">Immutable versions select services. Current delivery rules still determine the journey.</p></div>
      <button type="button" onClick={onRefresh} className="rounded-lg border border-white/10 px-3 py-2 text-xs font-semibold">Refresh</button>
    </div>
    {loadError && <p role="alert" className="mt-3 text-sm text-red-300">Presets could not be loaded: {loadError}</p>}
    {!loadError && <div className="mt-4 space-y-2">
      {catalog.coverageFailed && <p role="alert">Owner review eligibility unavailable. Refresh the catalogue.</p>}
      {(catalog.versions || []).length === 0 && <p className="text-sm text-slate-500">No visible preset versions yet.</p>}
      {(catalog.versions || []).map(version => {
        const departments = pipelineVersionDepartments(catalog, version.id)
        const needsReview = departments.length > 1 || templateById.get(version.pipeline_template_id)?.slug?.startsWith('sphere_')
        const history = (catalog.approvals || []).filter(row => row.pipeline_template_version_id === version.id)
        const selected = (catalog.selections || []).filter(item => item.pipeline_template_version_id === version.id)
          .sort((a, b) => a.position - b.position)
        const websitePageMarketing = selected.length === 2
          && selected.every(item => item.organization_id === version.organization_id
            && item.service_catalog?.organization_id === version.organization_id
            && item.service_catalog.id === item.service_id && item.service_catalog.is_active)
          && selected[0].service_catalog.slug === 'setup_development_website_page_build'
          && selected[0].service_catalog.department_id === 'development'
          && selected[1].service_catalog.slug === 'setup_marketing_page_seo_optimization'
          && selected[1].service_catalog.department_id === 'marketing'
          && !catalog.versions.some(row => row.pipeline_template_id === version.pipeline_template_id && row.version_number > version.version_number)
        const isPublished = published.has(version.id)
        const canApprove = !websitePageMarketing && needsReview && !isPublished
          && canApprovePipelineTemplateDepartment(membership, membership?.departmentId)
          && departments.includes(membership.departmentId)
        return <div key={version.id} className="rounded-xl border border-white/[0.06] bg-white/[0.025] px-3 py-3 text-sm">
          <span className="font-medium">{templateById.get(version.pipeline_template_id)?.slug || 'Pipeline'} · v{version.version_number} · {version.name}</span>
          <span className="ml-2 text-xs text-slate-500">{isPublished ? 'Published' : 'Draft'}</span>
          <p className="mt-1 text-xs text-slate-500">Departments: {departments.join(', ') || 'Selection unavailable'}</p>
          {websitePageMarketing && !isPublished && <p className="mt-1 text-xs text-slate-400">An organization admin can publish this Website plan. Marketing page SEO follows human delivery review.</p>}
          {needsReview && !websitePageMarketing && <WorkflowApprovalHistory rows={history}
            departments={departments} version={version.version_number} published={isPublished}
            busy={busy} ownerId={catalog.ownerId} ownerDepartments={membership?.role === 'system_owner' && catalog.ownerDepartments}
            onApprove={dept => onApprove(version.id, dept)} />}
          {!isPublished && (canApprove || canPublish) && <div className="mt-3 flex flex-wrap gap-2">
            {canApprove && <button type="button" disabled={busy} onClick={() => onApprove(version.id, membership.departmentId)} className="rounded-lg border border-violet-500/40 px-3 py-1.5 text-xs font-semibold text-violet-200 disabled:opacity-40">Approve exact v{version.version_number} for {membership.departmentId}</button>}
            {canPublish && websitePageMarketing && <button type="button" disabled={busy} onClick={() => onPublish(version.id, true)} className="workspace-button workspace-button-primary">Publish Website page build, review and Marketing page SEO · v{version.version_number}</button>}
            {canPublish && !websitePageMarketing && <button type="button" disabled={busy} onClick={() => onPublish(version.id)} className="rounded-lg bg-violet-500 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-40">Publish exact v{version.version_number}</button>}
          </div>}
        </div>
      })}
    </div>}
    {canDraft && !loadError && <form onSubmit={submit} className="mt-6 space-y-4 border-t border-white/[0.07] pt-5">
      <div><h3 className="text-sm font-semibold">Create an immutable draft version</h3><p className="mt-1 text-xs text-slate-500">Choose a new preset or copy the latest visible version. Department approval and publication are separate governed actions on each version.</p></div>
      {blank && starters.length > 0 && <label className="block text-xs">Start from an active service
        <select className={INPUT} disabled={busy} value="" onChange={event => {
          const row = starters.find(item => item.preset.serviceIds[0] === event.target.value)
          if (row) setForm(current => ({...current, ...row.preset}))
        }}>
          <option value="">Choose a draft or enter details manually</option>
          {starters.map(({preset}) => <option key={preset.serviceIds[0]} value={preset.serviceIds[0]}>{preset.name}</option>)}
        </select>
      </label>}
      <label className="block text-xs text-slate-400">Preset
        <select className={INPUT} value={templateId} onChange={event => selectTemplate(event.target.value)}>
          <option value="">New preset</option>
          {(catalog.templates || []).map(template => <option key={template.id} value={template.id}>{template.slug}</option>)}
        </select>
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-xs text-slate-400">Slug<input required readOnly={Boolean(templateId)} className={INPUT} value={form.slug} onChange={event => setForm(current => ({ ...current, slug: event.target.value }))} placeholder="website_delivery" /></label>
        <label className="text-xs text-slate-400">Version name<input required maxLength={160} className={INPUT} value={form.name} onChange={event => setForm(current => ({ ...current, name: event.target.value }))} /></label>
      </div>
      <label className="block text-xs text-slate-400">Description<textarea maxLength={4000} className={INPUT} value={form.description} onChange={event => setForm(current => ({ ...current, description: event.target.value }))} /></label>
      <label className="block text-xs text-slate-400">Change summary<textarea maxLength={1000} className={INPUT} value={form.changeSummary} onChange={event => setForm(current => ({ ...current, changeSummary: event.target.value }))} /></label>
      <fieldset><legend className="text-xs text-slate-400">Ordered services</legend><p className="mt-1 text-xs text-slate-500">Select services in the order they should appear in this preset.</p>
        <div className="mt-2 grid gap-2 sm:grid-cols-2">{services.map(service => <label key={service.id} className="flex items-start gap-2 rounded-lg border border-white/[0.06] p-2 text-xs text-slate-300"><input type="checkbox" checked={form.serviceIds.includes(service.id)} onChange={() => toggleService(service.id)} /><span>{service.name} · {service.department_id}</span></label>)}</div>
        {unavailable.length > 0 && <div role="alert" className="mt-2 text-xs text-amber-300">Unavailable inherited services must be removed before saving: {unavailable.map(id => <button key={id} type="button" onClick={() => toggleService(id)} className="ml-2 underline">Remove {id}</button>)}</div>}
        {form.serviceIds.length > 0 && <p className="mt-2 text-xs text-slate-500">Order: {form.serviceIds.map(id => services.find(service => service.id === id)?.name || id).join(' → ')}</p>}
      </fieldset>
      <button type="submit" disabled={busy || !form.slug || !form.name || !form.serviceIds.length || unavailable.length > 0} className="rounded-xl bg-violet-500 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-40">{busy ? 'Saving draft…' : 'Save draft version'}</button>
    </form>}
  </section>
}
