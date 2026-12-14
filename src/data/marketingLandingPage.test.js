import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { mountedEnvironment, elements } from './testSupport/designVideoDom.js';
import * as landing from './marketingLandingPage.js';
import * as workspace from './websitePageWorkspace.js';
import * as pipeline from './projectWorkPipeline.js';

const page = { id: 'p1', title: 'CCTV service', path: '/cctv/', url: 'https://example.com/cctv/' };
const observedAt = new Date().toISOString();
const health = { id: page.id, url: page.url, source: { url: page.url, observedAt, meta: { url: page.url, status: 200 } } };

test('readiness uses dated HTTP evidence for the exact landing page', () => {
  const check = (row, now = Date.parse(observedAt)) => landing.landingPageAvailability(page, row, now);
  assert.equal(check(health).url, page.url);
  for (const row of [null, { id: page.id, url: page.url, status: 'published' }, { ...health, id: 'other-page' },
    { ...health, source: { ...health.source, meta: { ...health.source.meta, status: 404 } } },
    { ...health, source: { ...health.source, meta: { ...health.source.meta, url: 'https://other.invalid/' } } },
    { ...health, audit: { state: 'failed', checkedAt: observedAt } }]) assert.equal(check(row).url, null);
  assert.equal(check(health, Date.parse(observedAt) + 3 * 86400000).url, null);
});

test('a selected landing page persists, reopens and can be cleared on the same activity', async t => {
  const env = mountedEnvironment();
  const prior = { document: globalThis.document, window: globalThis.window, IS_REACT_ACT_ENVIRONMENT: globalThis.IS_REACT_ACT_ENVIRONMENT };
  Object.assign(globalThis, { document: env.document, window: env.window, IS_REACT_ACT_ENVIRONMENT: true });
  const root = createRoot(env.container);
  t.after(async () => { await act(async () => root.unmount()); Object.assign(globalThis, prior); });
  const state = { project_id: 'project', record_kind: 'project_task', record_id: 'card', revision: 0, page_id: null, can_write: true };
  const writes = [];
  const rpc = (name, args) => {
    assert.equal(args.p_project, 'project');
    let data;
    if (name === 'marketing_activity_landing_page') data = { ...state };
    else if (name === 'website_page_index') data = { items: [page], total: 1 };
    else if (name === 'website_page_health') data = [health];
    else if (name === 'set_marketing_activity_landing_page') {
      assert.equal(args.p_card, state.record_id);
      assert.equal(args.p_expected_revision, state.revision);
      writes.push(args.p_page);
      state.page_id = args.p_page; state.revision++;
      data = { ...state };
    } else throw Error(name);
    const result = Promise.resolve({ data });
    result.abortSignal = () => result;
    return result;
  };
  const source = readFileSync(new URL('../components/MarketingLandingPage.jsx', import.meta.url), 'utf8');
  const code = transformSync(source, { loader: 'jsx', format: 'cjs', jsxFactory: 'React.createElement' }).code;
  const mod = { exports: {} };
  const modules = { react: React, 'react-router-dom': { Link: ({ to, children }) => React.createElement('a', { href: to }, children) },
    '../lib/supabase.js': { supabase: { rpc } }, '../data/websitePageWorkspace.js': workspace,
    '../data/projectWorkPipeline.js': pipeline, '../data/marketingLandingPage.js': landing };
  new Function('require','module','exports','React',code)(k => modules[k],mod,mod.exports,React);
  const mount = key => act(async () => root.render(React.createElement(mod.exports.default, {
    key, organizationId: 'org', projectId: 'project', recordKind: state.record_kind, recordId: state.record_id,
  })));
  const props = node => node?.[Object.keys(node).find(k => k.startsWith('__reactProps$'))];
  const button = name => elements(env.container,'button').find(b => b.textContent === name);
  const click = name => act(async () => props(button(name)).onClick());
  const choose = id => act(async () => props(elements(env.container,'select')[0]).onChange({ target: { value: id } }));
  await mount('first'); await click('Link a website page'); await choose(page.id); await click('Save page link');
  await mount('reopen');
  assert.match(env.container.textContent,/Live URL verified/);
  assert.ok(elements(env.container,'a').some(a => props(a).href === workspace.pageWorkspacePath('project',page.id,'wordpress')));
  await click('Change landing page'); await choose(''); await click('Save page link');
  assert.match(env.container.textContent,/No website landing page linked/);
  assert.deepEqual(writes,[page.id,null]);
  state.can_write = false; await mount('read-only'); assert.equal(button('Link a website page'),undefined);
});
