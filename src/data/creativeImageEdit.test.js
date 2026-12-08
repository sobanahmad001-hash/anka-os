import test from 'node:test'
import assert from 'node:assert/strict'
import {imageCropRect,validateImageEdit} from './creativeImageEdit.js'
test('image reframe uses the selected region without stretching or escaping the original',()=>{
 assert.deepEqual(imageCropRect(200,100,{aspect:'1:1',x:1,y:0,zoom:1}),[100,0,100,100])
 assert.deepEqual(imageCropRect(200,100,{aspect:'1:1',x:0,y:0,zoom:2}),[0,0,50,50])
 for(const edit of [{aspect:'other',x:0,y:0,zoom:1},{aspect:'1:1',x:2,y:0,zoom:1},{aspect:'1:1',x:0,y:0,zoom:0}])assert.throws(()=>validateImageEdit(edit))
})
