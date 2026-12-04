import {zipSync,strToU8} from 'fflate'
import code from './automaticBoardPlugin.js?raw'
import renderSource from './renderHomepageFrames.js?raw'
import homepageSource from './openHomepageHandoff.js?raw'
import {pluginId} from './automaticBoardReturn.js'

export function downloadAutomaticPlugin() {
  const manifest={name:'Raahbaan threshold v4',id:pluginId,api:'1.0.0',main:'code.js',editorType:['figma'],documentAccess:'dynamic-page',
    menu:[{name:'Branding · Return approved mood board',command:'branding'},{name:'Website · Render saved Homepage',command:'homepage'}],
    networkAccess:{allowedDomains:['https://anka-os.vercel.app',new URL(import.meta.env.VITE_SUPABASE_URL).origin]}}
  const bundle=renderSource+'\n'+homepageSource+'\nif(figma.command==="homepage"){openHomepageHandoff(figma,renderHomepageFrames)}else{\n'+code+'\n}'
  const files={'code.js':strToU8(bundle),'manifest.json':strToU8(JSON.stringify(manifest,null,2))}
  const url=URL.createObjectURL(new Blob([zipSync(files)],{type:'application/zip'}))
  const link=document.createElement('a')
  link.href=url
  link.download='raahbaan-v4-automatic-handoff.zip'
  link.click()
  setTimeout(()=>URL.revokeObjectURL(url),3000)
}
