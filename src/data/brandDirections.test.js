import test from 'node:test'
import assert from 'node:assert/strict'
import {readDirections,directionWorksheet} from './brandDirections.js'
import {brandSections} from './brandWorkspace.js'
test('three distinct directions map to the existing editable card format',()=>{
 const directions=['Editorial','Architectural','Botanical'].map(title=>({title,direction:'Grid',images:'Stone',palette:['#FAFAFA','#224455','#4F5555'],typography:'Serif',logo:'Wordmark',example:'A quiet hero'}))
 const parsed=readDirections(JSON.stringify({directions}))
 assert.deepEqual(Object.keys(directionWorksheet(parsed[1])),brandSections.mood.map(([key])=>key))
 assert.match(directionWorksheet(parsed[1])['Visual direction'],/Architectural/)
 assert.equal(readDirections(JSON.stringify({directions:directions.slice(1)})),null)
 directions[1].palette[0]='url(https://other.example)'
 assert.equal(readDirections(JSON.stringify({directions})),null)
})
