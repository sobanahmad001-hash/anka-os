import test from 'node:test'
import assert from 'node:assert/strict'
import {responsiveSections} from '../../supabase/functions/_shared/figmaFlow.js'

const box=(id,top,height,kind='group',children=[])=>({id,kind,children,style:{position:'absolute',top:top+'px',left:'0px',height:height+'px',width:'390px'}})
const title={...box('1:3',20,90,'paragraph'),text:'Example title'}
title.style.fontSize='38px'
const root=()=>box('1:1',0,440,'group',[box('1:2',0,160,'group',[structuredClone(title)]),box('1:4',160,280,'group',[box('1:5',0,280,'image')])])
test('measured stacks flow, preserve IDs and leave room for longer copy',()=>{
 const input=root()
 assert.ok(responsiveSections(input,390))
 const lead=input.children[0].children[0]
 assert.equal(lead.kind,'heading');assert.equal(lead.level,1)
 assert.equal(lead.style.height,undefined);assert.equal(lead.style.position,undefined)
 assert.equal(input.children[1].children[0].style.width,'100%')
})
test('overlapping artwork and ambiguous free layouts remain intact',()=>{
 const input=root();input.children[1].style.top='70px'
 const before=structuredClone(input)
 assert.equal(responsiveSections(input,390),false);assert.deepEqual(input,before)
})
