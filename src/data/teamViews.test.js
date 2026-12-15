import test from 'node:test'
import assert from 'node:assert/strict'
import {dayKey} from './teamQueue.js'
import {calendarEvents,deliveryStatus,mediaKind,weekDays,shiftWeek} from './teamViews.js'

test('calendar weeks start on Monday and span years and local clock changes',()=>{
  assert.deepEqual(weekDays('2027-01-03'),['2026-12-28','2026-12-29','2026-12-30','2026-12-31','2027-01-01','2027-01-02','2027-01-03'])
  assert.equal(shiftWeek('2026-03-02',1),'2026-03-09')
  assert.equal(shiftWeek('2026-03-09',-1),'2026-03-02')
})

test('deadlines, targets and local delivery instants remain distinct',()=>{
  const due='2026-12-19T00:20:00Z'
  const events=calendarEvents([
    {key:'a',card:{deadline:'2026-12-15',calendar_date:'2026-12-19',deliveries:[{state:'scheduled',due}]}},
    {key:'b',due:'2026-12-16',card:{calendar_date:'2026-12-16'}},
    {key:'c',card:{}},
  ])
  assert.deepEqual(events.map(e=>e.type),['Work due','Target date','Publication','Activity'])
  assert.equal(events[2].day,dayKey(new Date(due)))
  assert.equal(events[1].day,'2026-12-16')
  assert.equal(events[3].day,'')
})

test('each destination retains its own delivery confirmation',()=>{
  const items=calendarEvents([{key:'a',card:{deliveries:[
    {state:'delivered'},{state:'scheduled'},{state:'unknown'},{state:'submitted'},
  ]}}])
  assert.deepEqual(items.map(e=>deliveryStatus(e.delivery.state)),['Published','Scheduled','Check delivery','Submitted'])
})

test('preview only supported saved media types',()=>{
  const file_path='project/asset'
  assert.equal(mediaKind({file_path,filename:'DRAFT.PNG'}),'Image')
  assert.equal(mediaKind({file_path,filename:'cut.mp4'}),'Video')
  assert.equal(mediaKind({file_path,filename:'test.png.html'}),'File')
  assert.equal(mediaKind({filename:'test.jpg'}),'File')
  assert.equal(mediaKind({mobile:'frame'}),'Figma')
})
