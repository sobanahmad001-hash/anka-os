import {unzipSync,strFromU8} from 'fflate'
import {parseSalesCsv} from './salesCsv'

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
    if(doc.querySelector('parsererror'))throw Error('Invalid workbook XML.')
    return doc
  }
  const shared=files['xl/sharedStrings.xml']?Array.from(xml('xl/sharedStrings.xml').querySelectorAll('si'),el=>Array.from(el.querySelectorAll('t'),t=>t.textContent).join('')):[]
  const links=new Map(Array.from(xml('xl/_rels/workbook.xml.rels').querySelectorAll('Relationship'),r=>[r.getAttribute('Id'),r.getAttribute('Target')]))
  return Array.from(xml('xl/workbook.xml').querySelectorAll('sheet'),sheet=>{
    const target=links.get(sheet.getAttribute('r:id'))||''
    const path=target.startsWith('/xl/')?target.slice(1):'xl/'+target
    if(!files[path])return null
    return {name:sheet.getAttribute('name'),read:()=>{
      const rows=[]
      for(const row of xml(path).querySelectorAll('sheetData > row')){
        const values=[]
        for(const cell of row.querySelectorAll('c')){
          const letters=/^[A-Z]+/.exec(cell.getAttribute('r')||'')?.[0]
          if(!letters)continue
          const i=Array.from(letters).reduce((n,ch)=>n*26+ch.charCodeAt(0)-64,0)-1
          if(i>255)throw Error('Select a sheet with at most 256 columns.')
          const v=cell.querySelector('v')?.textContent||''
          values[i]=cell.getAttribute('t')==='s'?shared[Number(v)]||'':cell.getAttribute('t')==='inlineStr'?Array.from(cell.querySelectorAll('is t'),t=>t.textContent).join(''):v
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
