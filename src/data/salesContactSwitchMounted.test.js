import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { transformSync } from 'esbuild'
import { mountedEnvironment } from './testSupport/n1bMountedDom.js'
import * as activity from './salesActivitySave.js'

const props = node => node[Object.keys(node).find(key => key.startsWith('__reactProps$'))] || {}
const descendants = node => [node, ...node.childNodes.flatMap(descendants)]

function loadComponent(file, resolve) {
  const source = readFileSync(new URL(file, import.meta.url), 'utf8')
  const { code } = transformSync(source, { loader: 'jsx', format: 'cjs', jsxFactory: 'React.createElement' })
  const module = { exports: {} }
  new Function('require', 'module', 'exports', 'React', code)(resolve, module, module.exports, React)
  return module.exports
}

test('switching the Assistant contact isolates wrap-up drafts, delayed failures and retry IDs', async t => {
  const contacts = ['Alpha', 'Bravo'].map(id => ({ id, name: id, details: {} }))
  const calls = []
  let finishFirstSave
  const client = {
    async rpc(name, args) {
      if (name === 'sales_invited_role') return { data: 'rep' }
      assert.equal(name, 'sales_log_entry')
      calls.push(args)
      if (calls.length === 1) return new Promise(resolve => { finishFirstSave = resolve })
      return { data: args.entry_id }
    },
    from(table) {
      const isContact = table === 'sales_records'
      const rows = Promise.resolve({ data: isContact ? contacts : [], count: isContact ? contacts.length : 0 })
      const query = new Proxy({}, { get: (_, key) => key === 'then' ? rows.then.bind(rows) : () => query })
      return query
    },
  }
  const env = mountedEnvironment()
  const Element = env.window.HTMLElement.prototype
  const previousScroll = { scrollTo: Element.scrollTo, scrollIntoView: Element.scrollIntoView }
  Object.assign(Element, { scrollTo() {}, scrollIntoView() {} })
  const previous = Object.fromEntries(['document', 'window', 'IS_REACT_ACT_ENVIRONMENT', 'FormData'].map(key => [key, globalThis[key]]))
  class TestFormData extends FormData {
    constructor(form) {
      super()
      for (const field of descendants(form)) {
        const { name, value } = props(field)
        if (name) this.set(name, value ?? '')
      }
    }
  }
  Object.assign(globalThis, { document: env.document, window: env.window, IS_REACT_ACT_ENVIRONMENT: true, FormData: TestFormData })
  const root = createRoot(env.container)
  t.after(async () => {
    await act(async () => root.unmount())
    Object.assign(Element, previousScroll)
    Object.assign(globalThis, previous)
  })

  const empty = () => null
  const placeholders = { __esModule: true, default: empty, MyMailbox: empty, ContactMailbox: empty, AcquisitionTeam: empty, AcquisitionDay: empty }
  const modules = {
    react: React,
    '../lib/supabase': { supabase: client },
    '../context/AuthContext': { useAuth: () => ({ user: { id: 'agent' } }) },
    '../data/salesActivitySave.js': activity,
    '../data/salesAudit.js': { industryFor: () => '' },
    '../data/salesCallAssistant.js': {},
  }
  const resolve = name => modules[name] || placeholders
  modules['./SalesCallAssistant.jsx'] = loadComponent('../apps/SalesCallAssistant.jsx', resolve)
  const Workspace = loadComponent('../apps/SalesOnlyWorkspace.jsx', resolve).default
  await act(async () => root.render(React.createElement(Workspace)))
  const find = predicate => descendants(env.container).find(predicate)
  const button = find(node => node.tagName === 'BUTTON' && node.textContent === 'Sales Assistant')
  await act(async () => props(button).onClick())
  const selectContact = id => {
    const label = find(node => node.tagName === 'LABEL' && node.textContent.startsWith('Current contact'))
    const select = descendants(label).find(node => node.tagName === 'SELECT')
    return act(async () => props(select).onChange({ target: { value: id } }))
  }
  const editor = () => find(node => node.tagName === 'FORM' && descendants(node).some(child => props(child).name === 'summary'))
  const field = name => descendants(editor()).find(node => name === 'outcome' ? node.tagName === 'SELECT' && !props(node).name : props(node).name === name)
  const value = name => props(field(name)).value
  const change = (name, value) => act(async () => props(field(name)).onChange({ target: { value } }))
  const submit = () => props(editor()).onSubmit({ currentTarget: editor(), preventDefault() {} })

  await selectContact('Alpha')
  await change('outcome', 'Interested')
  await change('summary', 'Alpha conversation')
  await change('next', 'Alpha specific callback')
  await change('due', '2026-12-18T13:00')
  let pending
  await act(async () => { pending = submit() })
  await selectContact('Bravo')
  for (const name of ['outcome', 'summary', 'next', 'due']) assert.equal(value(name), '')
  assert.equal(value('kind'), 'Call')
  await change('kind', 'Note')
  await change('summary', 'Bravo conversation')
  await act(async () => { finishFirstSave({ error: { message: 'Unconfirmed Alpha save' } }); await pending })
  assert.doesNotMatch(env.container.textContent, /Unconfirmed Alpha/)
  assert.equal(value('summary'), 'Bravo conversation')
  await act(submit)
  assert.equal(calls[1].target, 'Bravo')
  assert.equal(calls[1].entry_kind, 'Note')
  await selectContact('Alpha')
  assert.match(env.container.textContent, /Unconfirmed Alpha save/)
  assert.equal(value('outcome'), 'Interested')
  assert.equal(value('summary'), 'Alpha conversation')
  assert.equal(value('next'), 'Alpha specific callback')
  assert.equal(value('due'), '2026-12-18T13:00')
  await act(submit)
  assert.equal(calls[0].target, 'Alpha')
  assert.deepEqual(calls[0], calls[2])
  assert.notEqual(calls[0].entry_id, calls[1].entry_id)
  assert.equal(value('summary'), '')
  assert.match(env.container.textContent, /Activity and follow-up saved/)
})
