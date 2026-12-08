import React from 'react'
import proposal from './page-design-studio.proposal.json'
export const project={id:'fixture-project',organization_id:'fixture-org',owner_id:'fixture-owner'}
export const page={id:'fixture-buyer',title:'Buyer',url:'https://fixture.example/buyer',path:'/buyer',revision:1,targets:[]}
const state=JSON.parse(sessionStorage.getItem('website-content-fixture')||'{"versions":[],"approved":[]}')
const persist=()=>sessionStorage.setItem('website-content-fixture',JSON.stringify(state))
const row={id:'saved-design',evidence:{input:{kind:'page_design',page_id:page.id},design:{proposal,payload_checksum:'a'.repeat(64),sources:{},version:{protected_sections:[]}}}}
window.fixture={state,calls:[]}
async function call(name,args){window.fixture.calls.push({name,args});
 if(name==='list_work_card_assets')return {data:{attached:state.versions.map(v=>({kind:'content',id:v.id,label:v.title})),options:[]}}
 if(name==='work_primary_asset')return {data:null}
 if(name==='save_hybrid_work_draft'){let v=state.versions.find(v=>v.id===args.p_request);if(!v){v={id:args.p_request,title:args.p_title,body:args.p_body,version:state.versions.length+1};state.versions.push(v);persist()}return {data:{version_id:v.id,card_id:page.id,project_id:project.id}}}
 if(name==='work_content_version')return {data:state.versions.find(v=>v.id===args.p_id)}
 if(name==='website_page_content_state')return {data:{approved:state.approved,selected_approval:state.approved.find(a=>a.version_id===args.p_version),can_approve:true}}
 if(name==='approve_website_page_content'){const v=state.versions.find(v=>v.id===args.p_version);if(!v)return {error:{message:'Draft unavailable'}};if(!state.approved.some(a=>a.version_id===v.id))state.approved.push({version_id:v.id,title:v.title,version:v.version,approval_id:args.p_request,approved_at:'2026-12-08'});persist();return {data:{id:args.p_request}}}
 if(name==='website_page_design_sources')return {data:{cards:[],boards:[],research:[]}}
 if(name==='read_website_page_design')return {data:[row]}
 return {data:[]}
}
export const supabase={rpc:(name,args)=>{const p=call(name,args);p.abortSignal=()=>p;return p}}
export function useAuth(){return {user:{id:'fixture-owner'}}}
export function usePageHealth(){return {rows:[],error:''}}
export function SearchConsolePage(){return <p>Fixture GSC observation</p>}
export function MoodboardCardImages(){return null}
export function driveFileId(){return null}
export default function Stub(){return null}
