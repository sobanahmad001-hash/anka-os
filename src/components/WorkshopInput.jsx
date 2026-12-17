import {addFiles,acceptedFiles} from '../data/workshopFiles.js'
import {useEffect,useRef,useState} from 'react'

export function downloadText(name,body){
 const url=URL.createObjectURL(new Blob([body],{type:'text/plain;charset=utf-8'}))
 const a=document.createElement('a')
 a.href=url;a.download=name;a.click()
 setTimeout(()=>URL.revokeObjectURL(url),1000)
}

// File selections stay local until Send.
export default function WorkshopInput({value,edit,disabled,children,files,setFiles,shared=false,analyze,setAnalyze}){
 const [notice,tell]=useState(''),[listening,show]=useState(false)
 const reader=useRef(null),mounted=useRef(false),latest=useRef({value,disabled,edit})
 const Recognition=window.SpeechRecognition||window.webkitSpeechRecognition
 useEffect(()=>{latest.current={value,disabled,edit}},[value,disabled,edit])
 useEffect(()=>{
  mounted.current=true
  return ()=>{mounted.current=false;reader.current?.abort()}
 },[])
 useEffect(()=>{if(disabled)reader.current?.abort()},[disabled])
 function append(text,start){
  if(!mounted.current||latest.current.disabled)return
  if(latest.current.value!==start){tell('Your text changed. Try adding the note again.');return}
  const next=[start,text.trim()].filter(Boolean).join('\n\n')
  if(next.length>4000){tell('Shorten the note to fit the 4,000 character limit.');return}
  latest.current.edit(next);tell('Added to your draft. Review before sending.')
 }
 function stage(list){
  if(disabled||!list?.length)return
  try{setFiles(addFiles(files,list));tell('')}catch(e){tell(e.message)}
 }
 async function attach(file){
  if(!file||disabled)return
  if(!/\.(txt|md|csv)$/i.test(file.name)||file.size>16000){tell('Choose a short TXT, MD or CSV note under 16 KB.');return}
  try{append(await file.text(),value)}catch{tell('Unable to read this file.')}
 }
 function listen(){
  if(reader.current){reader.current.stop();return}
  if(!window.confirm('Your browser may send speech to its transcription service. Start dictation?'))return
  try{
   const r=new Recognition()
   r.onresult=e=>append(e.results[0][0].transcript,value)
   r.onerror=()=>{if(mounted.current)tell('Voice input unavailable. You can type instead.')}
   r.onend=()=>{reader.current=null;if(mounted.current)show(false)}
   r.start();reader.current=r;show(true)
  }catch{tell('Voice input unavailable.')}
 }
 return <div className="ws-composer" onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();stage(e.dataTransfer.files)}}>
  {files.map(({file,id})=><div className="ws-attachment" key={id}>
   <span>{file.name} · {Math.ceil(file.size/1024)} KB</span>
   {/\.(txt|md|csv)$/i.test(file.name)&&<button type="button" disabled={disabled} onClick={()=>attach(file)}>Insert text</button>}
   <button type="button" disabled={disabled} aria-label={'Remove '+file.name} onClick={()=>{setFiles(files.filter(f=>f.id!==id));tell('')}}>×</button>
  </div>)}
  {!!files.length&&<>
   {setAnalyze&&<label className="ws-analysis"><input type="checkbox" checked={analyze} disabled={disabled} onChange={e=>setAnalyze(e.target.checked)}/> Analyze with Anka</label>}
   <p className="ac-small">{shared?'Shared with this assignment’s team on send.':setAnalyze&&analyze?
    'Sends files to OpenAI on submit · 10 MB total.':'Saved privately when you send. Only your text goes to AI.'}
    {setAnalyze&&analyze&&files.some(f=>f.contentType.startsWith('video/'))?' Videos use up to six frames each, without audio.':''}
    {' '}Files upload when you send. Reloading or signing out clears your selection.</p>
  </>}
  {children}
  <div className="tw-line"><label className="ws-file">＋ Attach<input aria-label="Attach files" title="Up to 3 files, 10 MB each" disabled={disabled} type="file" multiple accept={acceptedFiles} onChange={e=>{stage(e.target.files);e.target.value=''}}/></label>
   {Recognition&&<button type="button" disabled={disabled} onClick={listen}>{listening?'Stop':'Dictate'}</button>}
   <small>{value.length} / 4000</small>
  </div>
  {notice&&<small role="status">{notice}</small>}
 </div>
}
