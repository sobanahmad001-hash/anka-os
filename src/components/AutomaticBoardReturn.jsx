import {downloadAutomaticPlugin} from '../data/automaticBoardPackage.js'
import {useEffect,useState} from 'react'
import {projectSharedChat} from '../data/projectSharedChatRepository.js'
import {supabase} from '../lib/supabase.js'
import {moodCard} from '../data/brandingMoodStudy.js'
import {approvedBoardId} from '../data/approvedBoardHandoff.js'
import {attachReturnedFrame,fileKey,frameUrl,latestQueue,pluginId,queueText,receiptText} from '../data/automaticBoardReturn.js'

export default function AutomaticBoardReturn({project,study}) {
  const [notice,setNotice]=useState('')
  const inPlugin=window.parent!==window && new URLSearchParams(location.search).get('figmaHandoff')==='v4'
  const scope={organizationId:project.organization_id,projectId:project.id,channel:'branding'}
  async function queue() {
    try {
      await projectSharedChat.send(scope,{id:crypto.randomUUID(),body:queueText})
      setNotice('Queued for 15 minutes. Open Raahbaan threshold v4 in the linked Figma file.')
    }catch(e){setNotice(e.message)}
  }
  useEffect(()=>{
    if(!inPlugin)return
    let stopped=false,request,busy=false,completed=false,timer
    const controller=new AbortController()
    const ticketKey='raahbaan-v4-return:'+project.organization_id+':'+project.owner_id
    const callback=new URLSearchParams(location.hash.slice(1))
    const proof=crypto.randomUUID()
    const allowed=new Set(['https://www.figma.com','https://figma.com','https://app.figma.com'])
    const sourceOrigin=new URL(document.referrer || 'https://www.figma.com').origin
    if(!allowed.has(sourceOrigin)){setNotice('Open this handoff inside the installed Figma plugin.');return}
    async function poll(){
      if(stopped||completed||busy)return
      busy=true
      try{
        const rows=[];let cursor
        do{
          const page=await projectSharedChat.read(scope,{cursor,signal:controller.signal})
          rows.push(...page.messages)
          cursor=page.has_older?page.cursor:null
        }while(cursor && !stopped && !latestQueue(rows,project))
        request=latestQueue(rows,project)
        if(stopped)return
        if(request){
          if(callback.has('proof')){
            const ticket=JSON.parse(sessionStorage.getItem(ticketKey)||'null')
            if(!ticket || ticket.request!==request.id || ticket.proof!==callback.get('proof') || callback.get('request')!==request.id)throw Error('Return expired. Reopen the plugin to recover the queued handoff.')
            await finish({request:request.id,file:fileKey,node:callback.get('node')})
          }else{
            sessionStorage.setItem(ticketKey,JSON.stringify({request:request.id,proof}))
            setNotice('Resolving the approved frame in Figma.')
            window.parent.postMessage({pluginId,pluginMessage:{action:'resolve',request:request.id,proof,version:study.id,file:fileKey}},sourceOrigin)
          }
        }
        else setNotice('Waiting for an owner-queued v4 handoff.')
      }catch(e){if(!stopped)setNotice(e.message)}
      finally{busy=false}
    }
    async function finish(reply){
        const asset=await attachReturnedFrame(supabase,project,moodCard,reply,request)
        // Repeated deliveries of this queue item share one immutable chat receipt.
        const bytes=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode('figma-return:'+request.id)))
        const hex=Array.from(bytes.slice(0,16),v=>v.toString(16).padStart(2,'0')).join('')
        const id=[hex.slice(0,8),hex.slice(8,12),'4'+hex.slice(13,16),'8'+hex.slice(17,20),hex.slice(20,32)].join('-')
        await projectSharedChat.send(scope,{id,body:receiptText+' · asset '+asset+' · request '+request.id})
        sessionStorage.removeItem(ticketKey)
        window.history.replaceState(null,'',location.pathname+location.search)
        completed=true;setNotice('Attached and verified '+frameUrl)
        window.parent.postMessage({pluginId,pluginMessage:{action:'finished',request:request.id}},sourceOrigin)
    }
    poll();timer=setInterval(poll,4000)
    return()=>{stopped=true;clearInterval(timer);controller.abort()}
  },[inPlugin,project.id,project.organization_id,project.owner_id,study.id])
  return <div>{!inPlugin&&<><button onClick={downloadAutomaticPlugin}>Download automatic plugin update</button><button className="workspace-button" onClick={queue}>Queue automatic Figma handoff</button></>}<p role="status">{notice}</p></div>
}
