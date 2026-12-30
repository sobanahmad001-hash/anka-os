export const rate=(n,d)=>d?Math.round(n*100/d)+'%':'—'

export function territories(team){
 const keys=team.map(a=>a.enabled&&a.city?[a.sector,a.region,a.city].map(x=>(x||'').trim().toLowerCase()).join('|'):null)
 return keys.map(key=>!!key&&keys.indexOf(key)!==keys.lastIndexOf(key))
}

export function forecast(businesses,now=Date.now()){
 const end=now+30*86400000
 return businesses.flatMap(b=>{
  const groups=new Map()
  for(const d of b.deals){
   if(!['open','won'].includes(d.state))continue
   const currency=d.currency?.trim().toUpperCase()||'Unspecified'
   if(!groups.has(currency))groups.set(currency,{name:b.name,currency,open:0,won:0,risk:0,unpriced:0,next:0,undated:0})
   const g=groups.get(currency)
   const amount=Number(d.amount),close=Date.parse(d.close)
   const priced=d.amount!=null&&String(d.amount).trim()&&Number.isFinite(amount)&&amount>=0&&currency!=='Unspecified'
   if(!priced)g.unpriced++
   else g[d.state]+=amount
   if(d.state==='open'){
    if(!(Date.parse(d.due)>=now))g.risk++
    if(!Number.isFinite(close))g.undated++
    else if(priced&&close>=now&&close<end)g.next+=amount
   }
  }
  return [...groups.values()]
 })
}

export async function withDeadline(request,ms=6000){
 const controller=new AbortController()
 let timer
 try{
  return await Promise.race([request(controller.signal),new Promise((_,reject)=>{
   timer=setTimeout(()=>{reject(Error('timeout'));controller.abort()},ms)
  })])
 }finally{clearTimeout(timer)}
}

export function reviewDelayed(row,now=Date.now()){
 return ['waiting','running','sent','taken','empty'].includes(row.state)&&now-Date.parse(row.at)>3600000
}
