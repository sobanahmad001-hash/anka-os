export const WORK_CHAT_PROJECT = 'a4556902-376b-4c5f-b1ca-f1b5a9fadb90'
export const WORK_CHAT_CARD = 'ad8fc168-3938-4490-91cd-bdda60892305'

// A preview URL is not authorization. The existing card repository supplies
// current RLS-protected context; every execution adapter must reauthorize too.
export function workChatPreviewEnabled({hostname,search,projectId,cardId}) {
  const previewHost = hostname === 'localhost' || hostname === '127.0.0.1' ||
    /^anka-os-[a-z0-9-]+\.vercel\.app$/.test(hostname)
  return previewHost && new URLSearchParams(search).get('workChatPreview') === '1' &&
    projectId === WORK_CHAT_PROJECT && cardId === WORK_CHAT_CARD
}

const scopeKeys = ['organization_id','project_id','card_kind','card_id']
const sameScope = (a,b) => scopeKeys.every(key=>a?.[key]===b?.[key])
const frozen = value => {
  const freeze = item => {
    if (item && typeof item === 'object') {
      Object.values(item).forEach(freeze)
      Object.freeze(item)
    }
    return item
  }
  return freeze(structuredClone(value))
}

export function createWorkChatPreview({scope,adapter,recovery,requestId=()=>crypto.randomUUID()}) {
  const selected = frozen(scope)
  let context=null, proposal=null, approved=null, receipt=null, busy=false
  const restored=recovery?.read()
  if(restored){
    if(!sameScope(restored.context?.scope,selected)||(restored.proposal&&!sameScope(restored.proposal,selected))||
      (restored.approved&&(!restored.proposal||JSON.stringify(restored.approved)!==JSON.stringify(restored.proposal))))throw Error('Saved edit recovery does not match this card')
    context=frozen(restored.context);proposal=restored.proposal?frozen(restored.proposal):null
    approved=restored.approved?frozen(restored.approved):null;receipt=restored.receipt?frozen(restored.receipt):null
  }
  const persist=()=>recovery?.write({context,proposal,approved,receipt})
  async function exclusive(action) {
    if(busy) throw new Error('A card action is already running.')
    busy=true
    try{return await action()}finally{busy=false}
  }
  function verifyDraft(draft) {
    if(!sameScope(draft.scope,selected)||draft.status!=='draft'||!draft.version||!Number.isInteger(draft.post_id)||draft.post_id<=0||
      (context && draft.post_id!==context.post_id))
      throw new Error('The returned draft does not match this card.')
  }
  async function currentAccess() {
    const access=await adapter.authorize(selected)
    if(!sameScope(access.scope,selected)||!access.can_read) throw new Error('Current card access is required.')
    return access
  }
  return {
    snapshot:()=>frozen({context,proposal,approved,receipt}),
    read:()=>exclusive(async()=>{
      if(approved)throw Error('Recover the approved request before reading another draft')
      await currentAccess()
      const next=await adapter.read(selected);verifyDraft(next)
      context=frozen(next)
      persist()
      return context
    }),
    prepare:({title,blocks,summary})=>{
      if(busy||approved)throw new Error('Resolve the approved request before preparing another edit.')
      if(!context)throw new Error('Read the bound draft first.')
      if(!title?.trim()||!blocks?.trim()||!summary?.trim()||title.length>240||summary.length>1000||blocks.length>80000)throw new Error('Supply a bounded edit and change summary.')
      proposal=frozen({...selected,title,blocks,change_summary:summary,expected_version:context.version,request_id:requestId()})
      persist()
      return proposal
    },
    approve:expected=>{
      if(busy||!proposal||approved||expected!==proposal.request_id)throw new Error('Review this exact proposal before approving.')
      approved=proposal
      persist()
    },
    save:()=>exclusive(async()=>{
      if(!approved)throw new Error('Explicit approval is required before saving.')
      persist()
      const access=await currentAccess()
      if(!access.can_save||access.target_environment!=='disposable')throw new Error('An authorized disposable target is required for this preview.')
      // Retain the immutable command after any failure, including response loss.
      const next=await adapter.save(approved)
      verifyDraft(next.wordpress)
      if(next.published!==false||next.wordpress.request_id!==approved.request_id||
        next.wordpress.blocks!==approved.blocks||next.wordpress.title!==approved.title||
        !sameScope(next.work,selected)||next.work.request_id!==approved.request_id||
        !next.work.version_id||!Number.isInteger(next.wordpress.revision_id))throw new Error('Unverified save receipt; retry the original request.')
      if(receipt&&JSON.stringify(next)!==JSON.stringify(receipt))throw new Error('Retry returned a different receipt.')
      receipt=frozen(next);persist();return receipt
    }),
    reopen:()=>exclusive(async()=>{
      if(!receipt)throw new Error('Save a reviewed edit before reopening.')
      await currentAccess()
      const next=await adapter.read(selected);verifyDraft(next)
      if(next.version!==receipt.wordpress.version||next.blocks!==approved.blocks)throw new Error('The draft changed after the saved version. Do not overwrite it.')
      return frozen(next)
    }),
  }
}

// No fallback to the production OAuth broker, no caller-supplied provider URL,
// and no frontend credentials. A reviewed server adapter is a release gate.
export const unavailableWorkChatAdapter = {
  async authorize(){throw new Error('Disposable WordPress execution adapter is not connected. No page or Work version was changed.')},
}
