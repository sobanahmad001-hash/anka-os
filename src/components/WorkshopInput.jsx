import {useEffect,useRef,useState} from 'react'

export function downloadText(name,body){
 const url=URL.createObjectURL(new Blob([body],{type:'text/plain;charset=utf-8'}))
 const a=document.createElement('a')
 a.href=url;a.download=name;a.click()
 setTimeout(()=>URL.revokeObjectURL(url),1000)
}

// Text only. Nothing is uploaded until the author reviews and sends the prompt.
export default function WorkshopInput({value,edit,disabled,children}){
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
 return <div className="ws-composer" onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();attach(e.dataTransfer.files[0])}}>
  {children}
  <div className="tw-line"><label className="ws-file">＋ Add notes<input disabled={disabled} type="file" accept=".txt,.md,.csv" onChange={e=>{attach(e.target.files[0]);e.target.value=''}}/></label>
   {Recognition&&<button type="button" disabled={disabled} onClick={listen}>{listening?'Stop':'Dictate'}</button>}
   <small>{value.length} / 4000</small>
  </div>
  {notice&&<small role="status">{notice}</small>}
 </div>
}
