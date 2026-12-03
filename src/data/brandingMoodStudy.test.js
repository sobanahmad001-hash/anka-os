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
