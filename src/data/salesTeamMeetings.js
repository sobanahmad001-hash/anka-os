const day=86400000
export const weekdays=['Mon','Tue','Wed','Thu','Fri','Sat','Sun']
export const pktDate=now=>new Date(now+5*3600000).toISOString().slice(0,10)

export function repeatPlan(date,mode,custom,count){
 const from=Date.parse(date+'T00:00:00Z')
 if(!Number.isFinite(from))return null
 const isoDay=t=>(new Date(t).getUTCDay()+6)%7+1
 const first=isoDay(from)
 const days=mode==='Daily'?[1,2,3,4,5,6,7]:mode==='Weekdays'?[1,2,3,4,5]:mode==='Custom'?custom:[first]
 const n=mode==='Once'?1:Number(count)
 if(!days.includes(first)||!Number.isInteger(n)||n<1||n>60)return null
 let end=from
 for(let i=1;i<n;){
  end+=day
  if(days.includes(isoDay(end)))i++
 }
 return {days,count:n,last:new Date(end).toISOString().slice(0,10)}
}

export function nextMeeting(series,now){
 return series.filter(s=>s.state==='active').map(s=>({...s,at:s.starts.find(t=>Date.parse(t)+s.minutes*60000>now)}))
 .filter(s=>s.at).sort((a,b)=>Date.parse(a.at)-Date.parse(b.at))[0]
}
export function alertText(at,now){
 const delta=Date.parse(at)-now
 return delta<=0?'In progress':delta<=300000?'Starting within 5 min':delta<=900000?'Starting within 15 min':'Up next'
}
