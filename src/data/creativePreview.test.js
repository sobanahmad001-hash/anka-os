import {test} from 'node:test'
import assert from 'node:assert/strict'
import {figmaSource,designMedia} from './creativePreview.js'

test('Figma frame keeps its node, drops share metadata and respects pinned versions',()=>{
  const url='https://www.figma.com/file/ABC123/Frame?node-id=12-18&t=sensitive'
  const {original,embed}=figmaSource(url)
  assert.equal(original,url)
  assert.equal(embed,'https://embed.figma.com/design/ABC123?embed-host=anka-os&theme=system&node-id=12-18')
  assert.equal(figmaSource(url+'&version-id=12345').embed,undefined)
})
test('only Figma originals can become frame links',()=>{
  for(const url of ['https://figma.com.evil.invalid/design/1234','http://figma.com/file/123','https://evil@figma.com/file/123','javascript:alert(1)','invalid']) assert.equal(figmaSource(url),null)
})
test('active document types are never shown in an inline media preview',()=>{
  assert.equal(designMedia('new.MP4'),'video')
  assert.equal(designMedia('frame.2.png'),'image')
  for (const name of ['frame.svg','frame.png.html','frame.pdf','frame']) assert.equal(designMedia(name),null)
})
