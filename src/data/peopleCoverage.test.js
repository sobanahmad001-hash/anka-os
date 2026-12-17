import {test} from 'node:test'
import assert from 'node:assert/strict'
import {coverage} from './peopleCoverage.js'
const at='2030-01-01T05:00:00Z'
const staff={uid:'staff',sphereRole:'contributor',salesRole:'rep',meetings:2,sphere:1}
const link={source:'hrm',kind:'account',target:'staff',remote:'42',observed:at}
test('offboarding flags OS, Sales, engineering and delivery until checked separately',()=>{
 const [row]=coverage({at,people:[staff],links:[{...link,state:{status:'inactive',leaving:'completed'}}]})
 assert.ok(row.exit)
 for(const scope of ['OS','Sales','Diversify','delivery','appointments'])assert.ok(row.concerns.some(msg=>msg.includes(scope)))
})
test('unknown links and an outage cannot imply clearance',()=>{
 const [row]=coverage({at,people:[staff],links:[{...link,observed:'2030-01-01T04:39:59Z',state:{status:'active'}}]})
 assert.equal(row.state,null)
 assert.match(row.concerns.join(' '),/Refresh HRM/)
 assert.match(coverage({at,people:[staff],links:[]})[0].concerns[0],/identity/)
})
test('paired reporting line is resolved locally and future absences trigger handover review',()=>{
 const [row]=coverage({at,people:[staff,{uid:'lead',person:'Lead'}],links:[{...link,state:{manager:'43',away:[['2030-01-03','2030-01-03','partial']]}},{...link,remote:'43',target:'lead'}]})
 assert.equal(row.supervisor,'Lead')
 assert.match(row.concerns.join(' '),/delivery cover/)
})
