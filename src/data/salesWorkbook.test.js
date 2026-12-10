import test from 'node:test'
import assert from 'node:assert/strict'
import {DOMParser} from '@xmldom/xmldom'
import {zipSync,strToU8} from 'fflate'
import {workbookTabs,pastedSheet} from './salesWorkbook.js'

test('Google Sheets cells preserve commas and quoted multiline notes',()=>{
  assert.deepEqual(pastedSheet('Name\tBusiness\nPerson A\t"Company, Inc.\nWest"'),[['Name','Business'],['Person A','Company, Inc.\nWest']])
})
test('Excel selects worksheets by their relationship and preserves sparse text columns',()=>{
  globalThis.DOMParser=DOMParser
  try{
    const parts={'xl/workbook.xml':'<workbook xmlns:r="urn:rels"><sheets><sheet name="HVAC" r:id="rId5"/><sheet name="Real estate" r:id="rId2"/></sheets></workbook>',
      'xl/_rels/workbook.xml.rels':'<Relationships><Relationship Id="rId5" Target="worksheets/sheet2.xml"/><Relationship Id="rId2" Target="worksheets/sheet1.xml"/></Relationships>',
      'xl/sharedStrings.xml':'<sst><si><t>Example Realty</t></si></sst>',
      'xl/worksheets/sheet1.xml':'<worksheet><sheetData><row><c r="A1" t="s"><v>0</v></c><c r="C1" t="inlineStr"><is><t>+12025550174</t></is></c></row></sheetData></worksheet>',
      'xl/worksheets/sheet2.xml':'<worksheet><sheetData><row><c r="A1" t="inlineStr"><is><t>Example HVAC</t></is></c></row></sheetData></worksheet>'}
    const tabs=workbookTabs(zipSync(Object.fromEntries(Object.entries(parts).map(([p,v])=>[p,strToU8(v)]))))
    assert.deepEqual(tabs.map(t=>t.name),['HVAC','Real estate'])
    assert.deepEqual(tabs[1].read(),[['Example Realty','','+12025550174']])
  }finally{delete globalThis.DOMParser}
})