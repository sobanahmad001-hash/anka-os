import test from 'node:test'
import assert from 'node:assert/strict'
import {compareFigmaPageCopy} from './figmaPageCopy.js'

test('compares approved copy in reading order on each breakpoint including repeated text',()=>{
  const text=value=>({kind:'paragraph',text:value})
  const result=compareFigmaPageCopy('Hello   there\n\nCall today\nCall today',{
    desktop:{children:[{children:[text('Hello'),text('there')]},text('Call today'),text('Call today')]},
    mobile:{children:[text('Call today'),text('Hello there')]},
  })
  assert.equal(result.count,3)
  assert.deepEqual(result.desktop.missing,[])
  assert.deepEqual(result.mobile.missing,['Call today','Call today'])
  assert.equal(result.mobile.wording,'Call today Hello there')
})

test('whole words and punctuation survive a copy comparison', () => {
  const result = compareFigmaPageCopy('Cat\nCafé\n(24/7) + care', {
    desktop: {text: 'Cats Cafés (24/7) + care'},
    mobile: {text: 'Cats, Cat. Café (24/7) + care'},
  })
  assert.deepEqual(result.desktop.missing, ['Cat', 'Café'])
  assert.deepEqual(result.mobile.missing, [])
})
