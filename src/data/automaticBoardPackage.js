import {zipSync,strToU8} from 'fflate'
import code from './automaticBoardPlugin.js?raw'
import {pluginId} from './automaticBoardReturn.js'

export function downloadAutomaticPlugin() {
  const manifest={name:'Raahbaan threshold v4',id:pluginId,api:'1.0.0',main:'code.js',editorType:['figma'],documentAccess:'dynamic-page',
    networkAccess:{allowedDomains:['https://anka-os.vercel.app',new URL(import.meta.env.VITE_SUPABASE_URL).origin]}}
  const files={'code.js':strToU8(code),'manifest.json':strToU8(JSON.stringify(manifest,null,2))}
  const url=URL.createObjectURL(new Blob([zipSync(files)],{type:'application/zip'}))
  const link=document.createElement('a')
  link.href=url
  link.download='raahbaan-v4-automatic-handoff.zip'
  link.click()
  setTimeout(()=>URL.revokeObjectURL(url),3000)
}
