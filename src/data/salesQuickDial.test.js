import {test} from 'node:test'
import assert from 'node:assert/strict'
import {dialNumber,displayNumber} from './salesQuickDial.js'

test('US number pasted into Inbox or the phone menu is normalized consistently',()=>{
 for(const raw of ['2025550100','(202) 555-0100','1.202.555.0100','+1 202 555 0100',' +1\u00a0202–555–0100 ']){
  assert.equal(dialNumber(raw),'+12025550100')
  assert.equal(displayNumber(dialNumber(raw)),'(202) 555-0100')
 }
})
test('never extract a destination from names, extensions, codes or multiple numbers',()=>{
 for(const text of ['','Alex 2025550100','911','2025550100 x21','+2025550100','+442055550100','(202) 055-0100','+1 2025550100,12025550101','2025550100\n2025550111','*672025550100']){
  assert.equal(dialNumber(text),'')
 }
})
