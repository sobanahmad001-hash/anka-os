import {test} from 'node:test'
import assert from 'node:assert/strict'
import {parseSalesCsv,salesCsv} from './salesCsv.js'
test('quoted delimiters, newlines, escaped quotes, BOM and trailing empty cell',()=>{
  assert.deepEqual(parseSalesCsv('\uFEFFa,"b,c","x""y\nz",\r\n'),[['a','b,c','x"y\nz','']])
})
test('invalid quote boundaries fail with a row number',()=>{
  for(const text of ['a\nx"y','a\n"x"y','a\n"x'])assert.throws(()=>parseSalesCsv(text),/row 2/)
})
test('spreadsheet formulas are escaped even after leading whitespace',()=>{
  assert.deepEqual(parseSalesCsv(salesCsv([[' =1+1','@test','regular','a,b']])),[["' =1+1","'@test",'regular','a,b']])
})
