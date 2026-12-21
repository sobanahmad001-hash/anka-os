import test from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'

test('Sphere owner review is scoped to vacant departments and the exact draft', async t => {
  const server = await createServer({ optimizeDeps: { noDiscovery: true }, server: { middlewareMode: true, hmr: false }, appType: 'custom' })
  t.after(() => server.close())
  const { default: Panel } = await server.ssrLoadModule('/src/components/PipelineTemplateDraftPanel.jsx')
  const render = (role, ownerDepartments, approvals = [], publications = []) => renderToStaticMarkup(createElement(Panel, {
    membership: { organizationId: 'org', organization: { status: 'active' }, role, departmentId: 'design' },
    services: [], catalog: {
      templates: [{ id: 'preset', slug: 'sphere_design_handoff' }],
      versions: [{ id: 'draft', pipeline_template_id: 'preset', version_number: 2, name: 'Design handoff' }],
      selections: [{ pipeline_template_version_id: 'draft', service_catalog: { department_id: 'design' } }],
      ownerDepartments, ownerId: 'owner', approvals, publications,
    },
  }))
  const vote = { id: 'a', pipeline_template_version_id: 'draft', department_id: 'design',
    approved_by: 'owner', approval_basis: 'owner_no_active_head', approved_at: '2026-12-21T12:00:00Z' }
  const vacancies = ['content','design']
  assert.match(render('system_owner', vacancies), /Approve as owner · design · v2/)
  assert.doesNotMatch(render('system_owner', vacancies), /Approve as owner · content/)
  assert.doesNotMatch(render('operations_admin', vacancies), /Approve as owner/)
  assert.match(render('department_manager', []), /Approve exact v2 for design/)
  assert.match(render('system_owner', vacancies, [{ ...vote, pipeline_template_version_id: 'old' }]), /Approve as owner/)
  assert.match(render('system_owner', vacancies, [{ ...vote, approved_by: 'previous' }]), /Approve as owner/)
  assert.doesNotMatch(render('system_owner', vacancies, [vote]), /Approve as owner/)
  assert.match(render('system_owner', [], [vote]), /now requires a department head/)
  const published = render('system_owner', vacancies, [vote], [{ pipeline_template_version_id: 'draft' }])
  assert.match(published, /Owner approval \(no active department head\)/)
  assert.doesNotMatch(published, /Approve as owner|Publish exact/)
})
