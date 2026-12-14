import {useEffect,useRef,useState} from 'react'

export default function WordPressFrame({html,width}){
 const host=useRef(null),[available,setAvailable]=useState(width)
 useEffect(()=>{const observer=new ResizeObserver(([entry])=>setAvailable(entry.contentRect.width));observer.observe(host.current);return()=>observer.disconnect()},[])
 const scale=Math.min(1,available/width)
 return <div ref={host} style={{position:'relative',height:680*scale,overflow:'hidden'}}><iframe title="Saved WordPress page" sandbox="" referrerPolicy="no-referrer" srcDoc={html} style={{width,height:680,border:0,transform:'scale('+scale+')',transformOrigin:'top left',background:'white'}}/></div>
}
