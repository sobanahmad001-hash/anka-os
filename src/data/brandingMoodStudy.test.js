import test from 'node:test'
import assert from 'node:assert/strict'
import {pilotProject,approvedPositioning,visionId,initialStudy,encodeStudy,readStudy} from './brandingMoodStudy.js'
const project={id:pilotProject,organization_id:'org',owner_id:'owner'}
const row={id:'initial',project_id:pilotProject,organization_id:'org',author_id:'owner',channel:'branding',role:'user',body:encodeStudy(initialStudy,null,1)}
test('draft binds exact strategy and revision preserves its parent',()=>{
 const first=readStudy(row,project)
 assert.equal(first.vision,visionId)
 assert.equal(first.positioning,approvedPositioning)
 const revised=readStudy({...row,id:'revision',body:encodeStudy({...first,title:'Courtyard light',colors:['#A98160','#E3D7BD','#364638']},first.id,2)},project)
 assert.equal(revised.parent,first.id);assert.notDeepEqual(revised.colors,first.colors)
})
test('other channels, cards, organizations, authors and malformed colors are excluded',()=>{
 for(const patch of [{author_id:'another'},{channel:'website'},{organization_id:'other'},{body:row.body.replace('#E8DBC6','url(example)')},{body:row.body.replace(visionId,'other')}])assert.equal(readStudy({...row,...patch},project),null)
})

test('AI palette and source receipt survive saving and reopening a visual revision',async()=>{
 const {aiStudy,moodStudyPrompt}=await import('./brandingMoodStudy.js')
 const parent=readStudy(row,project)
 const palette=['#DECAA1','#516441','#32352A']
 const response={...row,id:'reply',role:'assistant',evidence:{action:'ai_reply',ai_run_id:'run',request_id:'operation'},
  body:JSON.stringify({type:'mood_board',card:parent.card,vision:visionId,parent:parent.id,
   colors:palette,panels:['Cut stone','Filtered sun','Quiet seating'],direction:'From street to shade.',title:'Courtyard'})}
 assert.ok(moodStudyPrompt(parent).includes(visionId))
 const proposal=aiStudy(response,project,parent)
 assert.deepEqual(proposal.colors,palette)
 const reopened=readStudy({...row,id:'revised',body:encodeStudy(proposal,parent.id,2)},project)
 assert.deepEqual(reopened.colors,palette)
 assert.deepEqual(reopened.aiSource,{reply:'reply',run:'run',request:'operation'})
 for(const invalid of [{...response,channel:'website'},{...response,role:'user'},{...response,evidence:{}},{...response,body:response.body.replace(visionId,'stale')}])assert.equal(aiStudy(invalid,project,parent),null)
})
