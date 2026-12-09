import test from 'node:test'
import assert from 'node:assert/strict'
import {automaticTextConnection} from '../../supabase/functions/_shared/automaticTextRouting.js'
const row=(id,model_id)=>({id,public_config:{model_id}})
test('routine routing selects eligible Luna deterministically among multiple mapped connectors',()=>{
 const rows=[row('sol','gpt-6.1-sol'),row('retired','gpt-4.1-2025-04-14'),row('premium','gpt-6-astra'),row('b','gpt-6-luna'),row('a','gpt-6-luna')]
 assert.equal(automaticTextConnection(rows).id,'a')
 assert.equal(automaticTextConnection([...rows].reverse()).id,'a')
 assert.equal(automaticTextConnection(rows,'substantive').id,'sol')
 assert.equal(automaticTextConnection([rows[0]]).id,'sol')
})
test('retired, premium-only, missing and zero configurations fail closed without any provider request',()=>{
 for(const rows of [[],[row('old','gpt-4.1')],[row('premium','gpt-6-astra')],[{id:'missing'}]])assert.equal(automaticTextConnection(rows),undefined)
})
