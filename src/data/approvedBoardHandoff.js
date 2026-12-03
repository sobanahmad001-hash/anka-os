import pluginSource from './renderApprovedBoard.js?raw'
export const approvedBoardId = 'a471f60e-25ed-4c99-be5b-6ead037e092a'
export const boardApproval = 'Owner approval · The measured threshold · Mood board v4 · '+approvedBoardId+' · approved for editable Figma handoff. Palette #F2F3EF / #20364C / #90999B.'

export function downloadBoardPlugin(study) {
  const code = '('+pluginSource.trim()+')(figma,'+JSON.stringify(study)+').then(()=>figma.closePlugin("Frame selected. Copy link to selection."),e=>figma.closePlugin(e.message))'
  const url=URL.createObjectURL(new Blob([code],{type:'text/javascript'}))
  const a=document.createElement('a')
  a.href=url
  a.download='code.js'
  a.click()
  setTimeout(()=>URL.revokeObjectURL(url),3000)
}
