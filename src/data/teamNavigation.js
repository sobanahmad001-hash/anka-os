// Never put search terms, draft content or signed file URLs into a shared link.
export function linkedWork(){
  try {
    const url=new URL(window.location.href)
    return {key:url.searchParams.get('teamWork')||'',mode:url.searchParams.get('teamRole')||'',screen:url.searchParams.get('teamView')||''}
  } catch{return {}}
}
export function updateLink(mode,screen,key,replace=false){
  try {
    const url=new URL(window.location.href)
    url.searchParams.set('teamRole',mode)
    url.searchParams.set('teamView',screen)
    if(key)url.searchParams.set('teamWork',key)
    else url.searchParams.delete('teamWork')
    if(url.href!==window.location.href)window.history[replace?'replaceState':'pushState'](window.history.state,'',url)
  }catch{/* Embedded hosts can prohibit history writes. */}
}
export function queueState(actor,mode,screen,data){
  try{
    const key='anka:queue:'+actor+':'+mode+':'+screen
    if(data)sessionStorage.setItem(key,JSON.stringify(data))
    else return JSON.parse(sessionStorage.getItem(key))||{}
  }catch{/* tab storage disabled */}
  return {}
}
