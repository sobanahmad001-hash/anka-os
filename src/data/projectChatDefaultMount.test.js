import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { transformSync } from 'esbuild'
import { mountedEnvironment } from './testSupport/n1bMountedDom.js'
import { buildProjectEngagementWorkspace } from './projectEngagementWorkspaceModel.js'
import * as navigation from './workshopNavigation.js'
const nativeRequire = createRequire(import.meta.url)
const nodes = node => [node, ...node.childNodes.flatMap(nodes)]
const propsOf = node => node[Object.keys(node).find(key => key.startsWith('__reactProps$'))]
const workspace = (org, id) => buildProjectEngagementWorkspace(Object.fromEntries([
  ['project', { id, organization_id: org, name: `${org}/${id}`, status: 'active', engagement_type: 'project' }],
  ...['memberships', 'profiles', 'workstreams', 'tasks', 'milestones', 'deliverables', 'deliverableVersions',
    'projectActivity', 'services', 'stages', 'stageDependencies', 'prerequisites', 'workItems', 'artifacts',
    'artifactVersions', 'artifactApprovals', 'engagementActivity'].map(key => [key, []]),
]))

test('project defaults to Work, preserves explicit tabs and rejects late cross-scope reads', async t => {
  const env = mountedEnvironment()
  const previous = { document: globalThis.document, window: globalThis.window, IS_REACT_ACT_ENVIRONMENT: globalThis.IS_REACT_ACT_ENVIRONMENT }
  Object.assign(globalThis, { document: env.document, window: env.window, IS_REACT_ACT_ENVIRONMENT: true })
  let organization = { activeOrganizationId: 'org-a', scopeRevision: 1, requestSignal: new AbortController().signal,
    activeMembership: { role: 'system_owner' }, handleOrganizationAccessError: () => false }
  let projectId = 'project-a', params = new URLSearchParams(), defer = false, resolveLate
  let withEngagement=false,stageProps,chatProps
  const repository = { get: async (id, org) => defer ? new Promise(resolve => { resolveLate = resolve }) : {...workspace(org,id),...(withEngagement?{engagement:{id:'eng-a'}}:{})} }
  const compiled = transformSync(readFileSync(new URL('../apps/ProjectEngagementWorkspace.jsx', import.meta.url), 'utf8'),
    { loader: 'jsx', format: 'cjs', jsxFactory: 'React.createElement' }).code
  const module = { exports: {} }
  const require = name => {
    if (name.includes('executionNavigation')) return {useExecutionNavigation:()=>[globalThis.localStorage?.getItem('test')==='on',()=>{}]}
    if (name.includes('AuthContext')) return {useAuth:()=>({user:{id:'actor-a'}})}
    if (name.includes('OrganizationContext')) return { useOrganization: () => organization }
    if (name.includes('projectEngagementWorkspace')) return { projectEngagementWorkspace: repository }
    if (name.includes('workshopNavigation')) return navigation
    if (name === 'react-router-dom') return { Link: props => React.createElement('a', { href: props.to }, props.children),
      useParams: () => ({ projectId }), useNavigate: () => () => {}, useSearchParams: () => [params, next => { params = next }] }
    if(name.includes('SharedProjectWork.jsx'))return {__esModule:true,default:props=>React.createElement('span',{'data-test-section':props.section},'SharedProjectWork.jsx')}
    if(name.includes('ProjectStagePlanPanel.jsx'))return {__esModule:true,default:props=>{stageProps=props;return null}}
    if(name.includes('ContextConversationPanel.jsx'))return {__esModule:true,default:props=>{chatProps=props;return React.createElement('span',null,'ContextConversationPanel.jsx::'+props.projectId+':'+props.contextKind)}}
    if (name === '../components/SearchConsole.jsx') return { SearchConsoleSettings: () => null }
    if (name === '../components/WebsiteTracking.jsx') return { WebsiteTrackingSettings: () => null }
    if (name.startsWith('../components/') || name.startsWith('./')) return { __esModule: true,
      default: props => React.createElement('span', null, `${name}:${props.organizationId || ''}:${props.projectId || ''}:${props.contextKind || ''}`) }
    return nativeRequire(name)
  }
  new Function('require', 'module', 'exports', 'React', compiled)(require, module, module.exports, React)
  const root = createRoot(env.container), Component = module.exports.default
  t.after(async () => { await act(async () => root.unmount()); Object.assign(globalThis, previous) })
  const render = () => act(async () => { root.render(React.createElement(Component)); await new Promise(resolve => setTimeout(resolve, 0)) })
  const selected = () => {
    const all = nodes(env.container)
    const tree = all.find(node => propsOf(node)?.['data-test-section'])
    if (tree) {
      const activeTab = all.find(node => propsOf(node)?.role === 'tab' && propsOf(node)?.['aria-selected'])
      assert.ok(activeTab)
      assert.equal(propsOf(all.find(node => propsOf(node)?.role === 'tabpanel'))?.['aria-labelledby'], propsOf(activeTab).id)
      assert.ok(all.some(node => propsOf(node)?.role === 'tablist'))
      return 'tree-' + propsOf(tree)['data-test-section']
    }
    return propsOf(all.find(node => propsOf(node)?.role === 'tabpanel'))?.['aria-labelledby']
  }
  await render()
  assert.equal(selected(), 'tree-work')
  assert.match(env.container.textContent, /SharedProjectWork.jsx/)
  assert.doesNotMatch(env.container.textContent, /ContextConversationPanel.jsx/)
  for (const [tab, primary] of [['overview', 'overview'], ['discussion', 'discussion'], ['work', 'work'],
    ['project-tasks', 'work'], ['engagement-work', 'work'], ['planning', 'work'], ['retainer-planning', 'work'],
    ['website-work','website-work'],['marketing-work','work'],['resources','overview'],['services', 'overview'], ['journey', 'overview'], ['outputs', 'outputs'], ['reviews', 'work'], ['activity', 'overview'],
    ['unknown', 'overview'], ['', 'overview']]) {
    params = new URLSearchParams({ tab }); await render()
    const treeSections = {overview:'overview',work:'work','website-work':'website-work','marketing-work':'marketing-work',resources:'resources',services:'services',outputs:'outputs',unknown:'overview','':'overview'}
    assert.equal(selected(), tab in treeSections ? 'tree-' + treeSections[tab] : `project-tab-${primary}`, tab)
    if(tab==='overview') assert.ok(nodes(env.container).some(n=>propsOf(n)?.['aria-label']==='Workspace summary'))
  }
  withEngagement=true
  const storage=globalThis.localStorage;globalThis.localStorage={getItem:()=> 'on'}
  t.after(()=>{globalThis.localStorage=storage})
  projectId='project-stage-three';params=new URLSearchParams({tab:'work'});await render()
  const output={version_id:'00000000-0000-4000-8000-000000000001',conversation_id:'00000000-0000-4000-8000-000000000002'}
  const previousStorage=globalThis.sessionStorage,values=new Map()
  globalThis.sessionStorage={getItem:k=>values.get(k)??null,removeItem:k=>values.delete(k)}
  try{
    const key='anka:direct-chat:b1:'+JSON.stringify(['actor-a','org-a','project_team',projectId,''])
    values.set(key,JSON.stringify({client_request_id:output.version_id,conversation_id:output.conversation_id}))
    assert.match(stageProps.onContinueProductStructure(output),/pending/)
    values.delete(key)
    values.set(key+':draft',JSON.stringify({new_conversation_id:output.version_id,conversation_id:output.version_id,text:'Keep my draft',expires_at:Date.now()+30000}))
    assert.match(stageProps.onContinueProductStructure(output),/other private conversation/)
    assert.equal(params.get('tab'),'work')
    assert.ok(values.has(key+':draft'))
    values.clear()
    await act(async()=>stageProps.onContinueProductStructure(output));await render()
    assert.equal(selected(),'project-tab-discussion')
    assert.deepEqual(chatProps.initialConversation,{id:output.conversation_id})
    assert.deepEqual(chatProps.productStructureSelection.output,output)
    assert.equal(chatProps.productStructureSelection.actorId,'actor-a')
    await act(async()=>chatProps.onProductStructureSelectionConsumed(chatProps.productStructureSelection.selectionId))
    assert.equal(chatProps.productStructureSelection,null)
    assert.deepEqual(chatProps.initialConversation,{id:output.conversation_id})
  }finally{globalThis.sessionStorage=previousStorage}
  withEngagement=false
  params = new URLSearchParams(); defer = true
  projectId = 'project-delayed'; await render()
  assert.equal(typeof resolveLate, 'function')
  defer = false
  organization = { ...organization, activeOrganizationId: 'org-b', scopeRevision: 2, requestSignal: new AbortController().signal }
  projectId = 'project-b'; await render()
  assert.equal(selected(),'project-tab-work')
  await act(async () => resolveLate(workspace('org-a', 'project-delayed')))
  assert.doesNotMatch(env.container.textContent, /project-delayed|org-a/)
  assert.equal(selected(), 'project-tab-work')
  const documentSource = readFileSync(new URL('../apps/LivingProjectReference.jsx', import.meta.url), 'utf8')
  assert.match(documentSource, /encodeURIComponent\(projectId\)\}\?tab=overview/)
})
