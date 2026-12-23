import {dayKey} from './teamQueue.js'
import {designMedia} from './creativePreview.js'

// Treat all-day project dates as calendar labels. Only platform instants get
// converted to the viewer's time zone. Local noon survives DST changes.
export function calendarDate(day) {
  return new Date(day+'T12:00:00')
}
export function weekDays(day) {
  const date=validDay(day)?calendarDate(day):new Date()
  date.setDate(date.getDate()-(date.getDay()+6)%7)
  return Array.from({length:7},()=>{
    const key=dayKey(date)
    date.setDate(date.getDate()+1)
    return key
  })
}
export function shiftWeek(day,direction) {
  const date=calendarDate(day)
  date.setDate(date.getDate()+7*direction)
  return dayKey(date)
}

function validDay(value) {
  return /^\d{4}-\d\d-\d\d$/.test(value) && dayKey(calendarDate(value))===value
}
function dueDate(value) {
  if(validDay(value)) return {day:value}
  if(!value || !Number.isFinite(Date.parse(value))) return {day:''}
  const at=new Date(value)
  return {day:dayKey(at),at}
}

export function deliveryEvents(rows) {
  return rows.flatMap(row=>(row.card.deliveries||[]).map((delivery,i)=>({
    key:row.key+'/delivery/'+i, row, type:'Publication', delivery,
    ...dueDate(delivery.due || delivery.due_at),
  })))
}
export function calendarEvents(rows) {
  return rows.flatMap(row=>{
    const items=deliveryEvents([row])
    const {deadline,due,calendar_date:target}=row.card
    const email=row.card.email_release
    if(email?.due&&['scheduled','preparing','sending','accepted','unknown'].includes(email.state)){
      items.push({key:row.key+'/campaign',row,type:'Email · '+email.state,...dueDate(email.due)})
    }
    const workDay=deadline || due
    const work=dueDate(workDay)
    if(work.day) items.push({key:row.key+'/work',row,type:'Work due',...work})
    if(validDay(target) && !items.some(item=>item.delivery)) {
      items.push({key:row.key+'/target',row,type:'Target date',day:target})
    }
    return items.length ? items : [{key:row.key,row,type:'Activity',day:''}]
  }).sort((a,b)=>(a.day||'9999').localeCompare(b.day||'9999') ||
    (a.at?.getTime()||0)-(b.at?.getTime()||0))
}

export function deliveryStatus(state) {
  switch(state) {
    case 'delivered': return 'Published'
    case 'scheduled': return 'Scheduled'
    case 'planned': return 'Planned'
    case 'submitted': return 'Submitted'
    case 'sending': return 'Sending'
    case 'failed': return 'Failed'
    default: return 'Check delivery'
  }
}

export function mediaKind(design) {
  const media=design?.file_path && designMedia(design.filename)
  if(media==='image') return 'Image'
  if(media==='video') return 'Video'
  if(design?.filename) return 'File'
  if(design?.figma || design?.desktop || design?.mobile) return 'Figma'
  return 'Design'
}
