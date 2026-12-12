import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../lib/supabase.js';
import { pageWorkspacePath } from '../data/websitePageWorkspace.js';
import { displayPageTitle } from '../data/projectWorkPipeline.js';
import { landingPageAvailability } from '../data/marketingLandingPage.js';

async function read(name, args, signal) {
  const { data, error } = await supabase.rpc(name, args).abortSignal(signal);
  if (error) throw error;
  return data;
}

export default function MarketingLandingPage({ organizationId, projectId, recordKind, recordId }) {
  const [state, setState] = useState(null);
  const [evidence, setEvidence] = useState(null);
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [editing, setEditing] = useState(false);
  const [options, setOptions] = useState(null);
  const [offset, setOffset] = useState(0);
  const [selected, setSelected] = useState('');
  const [saving, setSaving] = useState(false);
  const card = { p_org: organizationId, p_project: projectId, p_kind: recordKind, p_card: recordId };
  const project = { p_org: organizationId, p_project: projectId };
  const matches = value => value?.project_id === projectId && value.record_kind === recordKind && value.record_id === recordId;
  const [missing, setMissing] = useState(false);

  useEffect(() => {
    const c = new AbortController();
    setState(null); setEvidence(null); setMissing(false); setError('');
    read('marketing_activity_landing_page', card, c.signal).then(value => {
      if (c.signal.aborted) return;
      if (value === null) { setMissing(true); return; }
      if (!matches(value)) throw Error('Activity changed. Reopen the selected card.');
      setState(value);
    }).catch(e => { if (!c.signal.aborted) setError(e.message); });
    return () => c.abort();
  }, [organizationId, projectId, recordKind, recordId, refresh]);

  useEffect(() => {
    if (!state?.page_id || !matches(state)) return;
    const c = new AbortController();
    Promise.all([
      read('website_page_index', { ...project, p_page: state.page_id }, c.signal),
      read('website_page_health', { ...project, p_pages: [state.page_id] }, c.signal),
    ]).then(([inventory, health]) => {
      if (c.signal.aborted) return;
      const page = inventory.items.find(p => p.id === state.page_id);
      setEvidence({ page, ...landingPageAvailability(page, health.find(h => h.id === state.page_id)) });
    }).catch(e => { if (!c.signal.aborted) setError(e.message); });
    return () => c.abort();
  }, [organizationId, projectId, recordKind, recordId, state]);

  useEffect(() => {
    if (!editing) return;
    const c = new AbortController();
    setOptions(null);
    read('website_page_index', { ...project, p_offset: offset }, c.signal)
      .then(value => { if (!c.signal.aborted) setOptions(value); })
      .catch(e => { if (!c.signal.aborted) setError(e.message); });
    return () => c.abort();
  }, [organizationId, projectId, editing, offset]);

  async function save() {
    if (saving || !matches(state) || !state.can_write) return;
    setSaving(true); setError('');
    try {
      const { data, error: problem } = await supabase.rpc('set_marketing_activity_landing_page', {
        ...card, p_page: selected || null, p_expected_revision: state.revision,
      });
      if (problem) throw problem;
      if (!matches(data) || data.page_id !== (selected || null)) throw Error('Reload to check the saved landing page.');
      setEditing(false); setEvidence(null); setState(data);
    } catch (e) { setError(e.message); } finally { setSaving(false); }
  }

  if (missing) return null;
  return <section className="workspace-card p-4 space-y-2" aria-label="Marketing landing page">
    <h4>Website landing page</h4>
    {error && <p role="alert">{error} <button type="button" disabled={saving} onClick={() => { setEditing(false); setRefresh(n => n + 1); }}>Reload handoff</button></p>}
    {!state && !error && <p role="status">Loading landing page…</p>}
    {matches(state) && <>
      {state.page_id ? <>
        <Link to={pageWorkspacePath(projectId, state.page_id, 'wordpress')}>{displayPageTitle(evidence?.page?.title) || evidence?.page?.path || 'Open linked page'} →</Link>
        <p>{evidence?.label || (error ? 'Live evidence unavailable' : 'Checking live evidence…')}
          {evidence?.observedAt && <> · {new Date(evidence.observedAt).toLocaleString()}</>}</p>
        {evidence?.url && <a href={evidence.url} target="_blank" rel="noreferrer">Open verified URL</a>}
        <p className="text-sm">This check is for publication planning. Drafting and scheduling can continue.</p>
        {!editing && <button type="button" onClick={() => setRefresh(n => n + 1)}>Refresh evidence</button>}
      </> : <p>No website landing page linked.</p>}
      {state.can_write && !editing && <button type="button" onClick={() => {
        setSelected(state.page_id || ''); setOffset(0); setEditing(true); setError('');
      }}>{state.page_id ? 'Change landing page' : 'Link a website page'}</button>}
      {editing && <fieldset disabled={saving} className="space-y-2">
        <label>Page in this project <select value={selected} onChange={e => setSelected(e.target.value)}>
          <option value="">No landing page</option>
          {selected && !options?.items.some(x => x.id === selected) && <option value={selected}>Selected page</option>}
          {options?.items.map(p => <option key={p.id} value={p.id}>{displayPageTitle(p.title) || p.path} · {p.path}</option>)}
        </select></label>
        {options && options.total > options.items.length && <div>
          <button type="button" disabled={offset === 0} onClick={() => setOffset(n => Math.max(0,n - 25))}>Previous pages</button>
          <button type="button" disabled={offset + options.items.length >= options.total} onClick={() => setOffset(n => n + options.items.length)}>Next pages</button>
        </div>}
        <button type="button" disabled={selected === (state.page_id || '')} onClick={save}>{saving ? 'Saving…' : 'Save page link'}</button>
        <button type="button" onClick={() => setEditing(false)}>Cancel</button>
      </fieldset>}
    </>}
  </section>;
}
