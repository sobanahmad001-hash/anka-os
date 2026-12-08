import {unzipSync} from 'fflate'

export async function brandingDocument(file) {
  if (!file.size || file.size > 2 * 1024 * 1024) throw Error('Choose a document up to 2 MiB.')
  const bytes = new Uint8Array(await file.arrayBuffer())
  const extension = file.name.split('.').pop().toLowerCase()
  let text
  if (['txt', 'md'].includes(extension)) {
    text = new TextDecoder('utf-8', {fatal:true}).decode(bytes)
  } else if (extension === 'docx') {
    const path = 'word/document.xml'
    const entries = unzipSync(bytes, {filter(entry) {
      if (entry.name !== path) return false
      if (entry.originalSize > 2 * 1024 * 1024) throw Error('The DOCX document is too large.')
      return true
    }})
    if (!entries[path]) throw Error('Choose a DOCX with a main document.')
    const xml = new DOMParser().parseFromString(new TextDecoder().decode(entries[path]), 'application/xml')
    if (xml.querySelector('parsererror')) throw Error('The DOCX text could not be read.')
    const ns = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
    text = Array.from(xml.getElementsByTagNameNS(ns,'p'), p =>
      Array.from(p.getElementsByTagNameNS(ns,'t'), t => t.textContent).join('')).join('\n')
  } else if (extension === 'pdf') {
    const {getDocumentProxy,extractText} = await import('unpdf')
    const pdf = await getDocumentProxy(bytes.slice(), {isEvalSupported:false,useSystemFonts:false})
    try {
      if (pdf.numPages > 20) throw Error('Choose up to 20 pages.')
      text = (await extractText(pdf, {mergePages:true})).text
    } finally { await pdf.destroy() }
  } else throw Error('Choose a PDF, DOCX, TXT or Markdown file.')
  text = text.trim()
  if (!text || /\u0000/.test(text)) throw Error('The document has no readable text.')
  const sha256 = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)), n=>n.toString(16).padStart(2,'0')).join('')
  return {name:file.name, sha256, text}
}
