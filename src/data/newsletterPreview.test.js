import test from 'node:test'
import assert from 'node:assert/strict'
import { newsletterHTML, layoutError, newsletterDefaults } from './newsletterPreview.js'

const design={...newsletterDefaults('Studio & Co','News'),button:'See details',url:'https://example.test/path?a=1&b=2'}

test('branded email renders escaped content, paragraphs and lists in both responsive views',()=>{
  const body='Hi team,\n\n- One\n- Two\n\n<img src=x onerror="alert(1)">'
  const html=newsletterHTML({...design,headline:'<script>bad()</script>'},body)
  assert.match(html,/Studio &amp; Co/)
  assert.match(html,/&lt;script&gt;/)
  assert.doesNotMatch(html,/<script|<img|<form|onload=/i)
  assert.match(html,/<li[^>]*>Two<\/li>/)
  assert.match(html,/max-width:600px/)
  assert.match(html,/@media/)
  assert.match(html,/href="https:\/\/example.test\/path\?a=1&amp;b=2"/)
  assert.equal(layoutError(design),'')
})

test('unsafe links, incomplete buttons and CSS tricks never become active markup',()=>{
  for(const url of ['http://example.test','javascript:alert(1)','https://a@b.com','//evil','https://bad.example/" onclick="x','https://no\nwhere.test','']){
    assert.ok(layoutError({...design,url}))
    assert.doesNotMatch(newsletterHTML({...design,url},'copy'),/href=/)
  }
  assert.ok(layoutError({...design,button:''}))
  assert.ok(layoutError({...design,brand:'  '}))
  const color='red;background:url(https://example.test)'
  assert.ok(layoutError({...design,color}))
  assert.doesNotMatch(newsletterHTML({...design,color},'Test'),/background:url/)
})
