import test from 'node:test'
import assert from 'node:assert/strict'
import {contextText} from './teamWorkshop.js'

test('workshop distinguishes a suggestion from a confirmed design and requests missing selections',()=>{
 const pair={desktop:'1:4',mobile:'2:8'}
 const text=status=>contextText({frame_choice:{...pair,status}})
 assert.match(text('review'),/confirmation needed.*1:4.*2:8/)
 assert.match(text('confirmed'),/Manager-selected/)
 assert.match(text('automatic'),/Automatic/)
 assert.match(contextText({frame_choice:{status:'unmatched'}}),/No current Figma pair/)
})
test('an older brief cannot override fresh scan links or alter saved text',()=>{
 const original='Check desktop 412:2465 and mobile 47:217 at 10:00.'
 const page={brief:original}
 const text=contextText({page,knowledge:{system:original},frame_choice:{desktop:'439:1955',mobile:'439:2179',status:'review'}})
 assert.doesNotMatch(text,/412:2465|47:217/)
 assert.match(text,/439:1955.*439:2179/)
 assert.match(text,/10:00/)
 assert.equal(page.brief,original)
})
