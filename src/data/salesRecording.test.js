import test from 'node:test'
import assert from 'node:assert/strict'
import {mp3Seconds} from '../../supabase/functions/sales-research/mp3Seconds.js'
test('derive audio duration from complete frames before reserving money',()=>{
 const bytes=new Uint8Array(417*100)
 for(let i=0;i<100;i++)bytes.set([255,251,144,0],417*i)
 assert.equal(mp3Seconds(bytes),3)
 assert.throws(()=>mp3Seconds(bytes.slice(0,-1)))
 assert.throws(()=>mp3Seconds(new Uint8Array(200)))
})