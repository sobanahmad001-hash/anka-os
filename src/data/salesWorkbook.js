import {unzipSync,strFromU8} from 'fflate'
import {parseSalesCsv} from './salesCsv.js'

export function workbookTabs(bytes) {
  let total=0
  const files=unzipSync(bytes,{filter:entry=>{
    if(!/^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|worksheets\/sheet\d+\.xml)$/.test(entry.name))return false
    total+=entry.originalSize
    if(total>24*1024*1024)throw Error('Workbook exceeds the 24 MB expanded size limit.')
    return true
  }})
  function xml(path){
    if(!files[path])throw Error('Unsupported workbook layout.')
    const doc=new DOMParser().parseFromString(strFromU8(files[path]),'application/xml')
    if(doc.getElementsByTagName('parsererror').length)throw Error('Invalid workbook XML.')
    return doc
  }
  const shared=files['xl/sharedStrings.xml']?Array.from(xml('xl/sharedStrings.xml').getElementsByTagName('si'),el=>Array.from(el.getElementsByTagName('t'),t=>t.textContent).join('')):[]
  const links=new Map(Array.from(xml('xl/_rels/workbook.xml.rels').getElementsByTagName('Relationship'),r=>[r.getAttribute('Id'),r.getAttribute('Target')]))
  return Array.from(xml('xl/workbook.xml').getElementsByTagName('sheet'),sheet=>{
    const target=links.get(sheet.getAttribute('r:id'))||''
    const path=target.startsWith('/xl/')?target.slice(1):'xl/'+target
    if(!files[path])return null
    return {name:sheet.getAttribute('name'),read:()=>{
      const rows=[]
      for(const row of Array.from(xml(path).getElementsByTagName('row'))){
        const values=[]
        for(const cell of Array.from(row.getElementsByTagName('c'))){
          const letters=/^[A-Z]+/.exec(cell.getAttribute('r')||'')?.[0]
          if(!letters)continue
          const i=Array.from(letters).reduce((n,ch)=>n*26+ch.charCodeAt(0)-64,0)-1
          if(i>255)throw Error('Select a sheet with at most 256 columns.')
          const v=cell.getElementsByTagName('v')[0]?.textContent||''
          values[i]=cell.getAttribute('t')==='s'?shared[Number(v)]||'':cell.getAttribute('t')==='inlineStr'?Array.from(cell.getElementsByTagName('t'),t=>t.textContent).join(''):v
        }
        if(values.some(v=>v?.trim()))rows.push(Array.from(values,v=>v||''))
        if(rows.length>5001)throw Error('Choose at most 5,000 contacts per import.')
      }
      return rows
    }}
  }).filter(Boolean)
}
export function pastedSheet(text){
  return parseSalesCsv(text,'\t')
}
