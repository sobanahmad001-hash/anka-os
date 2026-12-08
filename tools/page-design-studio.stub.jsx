import React,{useState} from 'react'
import proposal from './page-design-studio.proposal.json'
import {updateWebsiteDesignSection} from '../supabase/functions/_shared/websiteDesignVersions.js'
export const project={id:'fixture-project',organization_id:'fixture-org',owner_id:'fixture-owner',name:'Disposable Buyer/Seller'}
export const pages=['Home','Buyer','Seller','Financing','Viewing','Offers','About','Contact'].map((title,i)=>({id:'page-'+i,title,path:i?'/'+title.toLowerCase():'/',url:'https://fixture.example/'+(i?title.toLowerCase():''),revision:1,targets:[{query:title+' advice',role:'primary'}]}))
const rows=Object.fromEntries(pages.map(page=>{const p=structuredClone(proposal);p.content.title=page.title;p.content.sections[0].heading=page.title+' — a considered next step';return [page.id,page.title==='Contact'?[]:[{id:'version-'+page.id,created_at:'2026-12-08T12:00:00Z',evidence:{input:{kind:'page_design',page_id:page.id},design:{proposal:p,payload_checksum:'a'.repeat(64),version:{protected_sections:[]}}}}]]}))
window.fixture={calls:[],rows,stale:false}
export const supabase={rpc:async(name,args)=>{
 window.fixture.calls.push({name,args})
 if(name==='read_website_product_tree')return {data:{revision:1,groups:[],placements:{'page-3':'page-1','page-4':'page-1','page-5':'page-1'}}}
 if(name==='read_website_page_design')return {data:rows[args.p_page]||[]}
 if(name==='website_page_design_sources')return {data:{cards:[],boards:[],research:[]}}
 if(name==='save_website_design_section'){
  const current=rows[args.p_page][0]
  if(window.fixture.stale||current.id!==args.p_base)return {error:{message:'A newer version exists; reopen before editing'}}
  const next=structuredClone(current);next.id=args.p_request;next.evidence.design.proposal=updateWebsiteDesignSection(current.evidence.design.proposal,args.p_section,args.p_patch);rows[args.p_page].unshift(next);return {data:next}
 }
 return {data:[]}
}}
export function useAuth(){return {user:{id:'fixture-owner'}}}
export function SearchConsolePage(){return <p>Fixture GSC evidence</p>}
export default function FixtureAction({input,requestLabel}){const [text,setText]=useState('');return input?<section><p>{requestLabel}</p><textarea aria-label="Fixture Anka request" value={text} onChange={e=>setText(e.target.value)}/><button onClick={()=>window.fixture.calls.push({name:'fixture-chat',input,text})}>Send fixture request</button></section>:<p>Existing scoped approval or image workflow (covered separately).</p>}
