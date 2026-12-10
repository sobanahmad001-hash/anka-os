import assert from 'node:assert/strict'
import test from 'node:test'
import {documentSections,matchDestination,mergeTargets,sheetEntries} from './contentIntake.js'

const cards=[{title:'Buyer',path:'/buyer',key:'page:buyer'},{title:'Launch',key:'engagement_work_item:launch'}]
test('preserves supplied wording while mapping one document across services',()=>{
  const sections=documentSections('Page: Buyer\nExact wording.\n\nMarketing asset: Launch\nOur launch caption.', 'brief.docx',cards)
  assert.deepEqual(sections.map(s=>s.destination),cards.map(c=>c.key))
  assert.equal(sections[0].body,'Page: Buyer\nExact wording.\n')
  assert.equal(sections[1].body,'Marketing asset: Launch\nOur launch caption.')
})
test('duplicate and missing destinations require review',()=>{
  assert.equal(matchDestination('Buyer',[...cards,cards[0]]),'')
  assert.equal(matchDestination('Unknown',cards),'')
})
test('one spreadsheet row can supply both copy and a keyword',()=>{
  const sheet={name:'Buyer pages',rows:[{cells:['Page','Copy','Keyword','Intent','Locale','Role']},
    {row:2,cells:['/buyer','Call us.','buyer advice','research','en-PK','Primary']}]}
  const [copy,keyword]=sheetEntries(sheet,'targets.xlsx',cards)
  assert.equal(copy.body,'Call us.')
  assert.equal(keyword.destination,'page:buyer')
  const targets=mergeTargets({mode:'none'},keyword)
  assert.equal(targets[0].role,'primary')
  assert.equal(mergeTargets({mode:'targets',targets},keyword),null)
  assert.throws(()=>mergeTargets({mode:'targets',targets},{...keyword,body:'Another term'}),/primary/)
  assert.throws(()=>mergeTargets({mode:'targets',targets},{...keyword,intent:'different'}),/different/)
})
