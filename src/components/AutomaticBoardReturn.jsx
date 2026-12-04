import {downloadAutomaticPlugin} from '../data/automaticBoardPackage.js'
import {useEffect,useState} from 'react'
import {projectSharedChat} from '../data/projectSharedChatRepository.js'
import {supabase} from '../lib/supabase.js'
import {moodCard} from '../data/brandingMoodStudy.js'
import {approvedBoardId} from '../data/approvedBoardHandoff.js'
import {attachReturnedFrame,fileKey,frameUrl,latestQueue,nodeId,pluginId,queueText,receiptText} from '../data/automaticBoardReturn.js'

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
        if(request)window.parent.postMessage({pluginId,pluginMessage:{action:'resolve',request:request.id,version:study.id,file:fileKey}},sourceOrigin)
        else setNotice('Waiting for an owner-queued v4 handoff.')
      }catch(e){if(!stopped)setNotice(e.message)}
      finally{busy=false}
    }
    async function receive(event){
      if(stopped||completed||busy||event.source!==window.parent||event.origin!==sourceOrigin)return
      const reply=event.data?.pluginMessage
      if(!request||reply?.request!==request.id||reply.version!==approvedBoardId)return
      if(reply.error){setNotice(reply.error);return}
      if(reply.action!=='resolved'||reply.node!==nodeId)return
      if(!latestQueue([request],project))return
      busy=true
      try{
        const asset=await attachReturnedFrame(supabase,project,moodCard,reply,request)
        // Repeated deliveries of this queue item share one immutable chat receipt.
        const bytes=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode('figma-return:'+request.id)))
        const hex=Array.from(bytes.slice(0,16),v=>v.toString(16).padStart(2,'0')).join('')
        const id=[hex.slice(0,8),hex.slice(8,12),'4'+hex.slice(13,16),'8'+hex.slice(17,20),hex.slice(20,32)].join('-')
        await projectSharedChat.send(scope,{id,body:receiptText+' · asset '+asset+' · request '+request.id})
        completed=true;setNotice('Attached and verified '+frameUrl)
        window.parent.postMessage({pluginId,pluginMessage:{action:'finished',request:request.id}},sourceOrigin)
      }catch(e){setNotice(e.message)}finally{busy=false}
    }
    window.addEventListener('message',receive)
    poll();timer=setInterval(poll,4000)
    return()=>{stopped=true;clearInterval(timer);controller.abort();window.removeEventListener('message',receive)}
  },[inPlugin,project.id,project.organization_id,project.owner_id,study.id])
  return <div>{!inPlugin&&<><button onClick={downloadAutomaticPlugin}>Download automatic plugin update</button><button className="workspace-button" onClick={queue}>Queue automatic Figma handoff</button></>}<p role="status">{notice}</p></div>
}
