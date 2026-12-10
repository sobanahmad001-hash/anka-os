import {unzipSync} from 'fflate'
import {structuredPages} from './contentIntake.js'

export async function readContentWord(file,cards) {
  if (!file.size || file.size>2*1024*1024) throw Error('Choose a Word document up to 2 MiB.')
  const path='word/document.xml'
  const files=unzipSync(new Uint8Array(await file.arrayBuffer()),{filter:entry=>{
    if(entry.name!==path)return false
    if(entry.originalSize>2*1024*1024)throw Error('Word document text is too large.')
    return true
  }})
  if(!files[path])throw Error('The Word document has no main text.')
  const xml=new DOMParser().parseFromString(new TextDecoder().decode(files[path]),'application/xml')
  if(xml.querySelector('parsererror'))throw Error('The Word document could not be read.')
  const ns='http://schemas.openxmlformats.org/wordprocessingml/2006/main'
  const body=xml.getElementsByTagNameNS(ns,'body')[0]
  if(!body)return null
  const words=node=>Array.from(node.getElementsByTagNameNS(ns,'*')).map(n=>{
    if(n.localName==='t')return n.textContent
    if(n.localName==='br'||n.localName==='cr')return '\n'
    return n.localName==='tab'?'\t':''
  }).join('')
  const blocks=Array.from(body.children).filter(n=>n.localName==='p'||n.localName==='tbl').map(node=>node.localName==='tbl'
    ? {rows:Array.from(node.children).filter(n=>n.localName==='tr').map(row=>Array.from(row.children).filter(n=>n.localName==='tc').map(words))}
    : {text:words(node)})
  return structuredPages(blocks,file.name,cards)
}
