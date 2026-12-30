import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { transformSync } from 'esbuild'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { mountedEnvironment } from './testSupport/n1bMountedDom.js'

test('login visibility toggles the same field, preserves input and masks on submit', async t => {
  const env = mountedEnvironment()
  const prior = { document: globalThis.document, window: globalThis.window, IS_REACT_ACT_ENVIRONMENT: globalThis.IS_REACT_ACT_ENVIRONMENT }
  Object.assign(globalThis, { document: env.document, window: env.window, IS_REACT_ACT_ENVIRONMENT: true })
  const root = createRoot(env.container)
  t.after(async () => {
    await act(async () => root.unmount())
    Object.assign(globalThis, prior)
  })

  const calls = []
  const imports = {
    react: React,
    'react-router-dom': { Link: 'a', useLocation: () => ({search:'?returnTo=/sphere/sales'}), useNavigate: () => () => {} },
    '../context/AuthContext.jsx': { useAuth: () => ({ signIn: async (...args) => calls.push(args) }) },
    '../data/automaticBoardReturn.js': { bridgePath: '/bridge' },
  }
  const source = readFileSync(new URL('../pages/Login.jsx', import.meta.url), 'utf8')
  const { code } = transformSync(source, { loader:'jsx', format:'cjs' })
  const mod = {exports:{}}
  new Function('module','require','React',code)(mod, key => imports[key], React)
  await act(async () => root.render(React.createElement(mod.exports.default)))
  const nodes = node => [node, ...node.childNodes.flatMap(nodes)]
  const find = match => nodes(env.container).find(match)
  const props = node => node[Object.keys(node).find(key => key.startsWith('__reactProps$'))]
  const password = find(node => node.getAttribute?.('id') === 'sign-in-password')
  const toggle = find(node => node.tagName === 'BUTTON' && node.type === 'button')
  assert.ok(toggle, 'A separate visibility button should not submit the form')
  assert.equal(password.type, 'password')
  await act(async () => props(password).onChange({target:{value:'sample only'}}))
  for (const type of ['text','password','text']) {
    await act(async () => props(toggle).onClick())
    assert.equal(password.type, type)
    assert.equal(password.value, 'sample only')
    assert.equal(props(password).autoComplete, 'current-password')
    assert.equal(toggle.getAttribute('aria-label'), type === 'text' ? 'Hide password' : 'Show password')
    assert.equal(calls.length, 0)
  }
  await act(async () => props(find(node => node.tagName === 'FORM')).onSubmit({preventDefault(){}}))
  assert.deepEqual(calls, [['','sample only']])
  assert.equal(password.type, 'password')
})
