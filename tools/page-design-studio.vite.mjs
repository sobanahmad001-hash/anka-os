import {defineConfig} from 'vite'
import react from '@vitejs/plugin-react'
import path from 'node:path'
const stub=path.resolve('tools/page-design-studio.stub.jsx')
export default defineConfig({optimizeDeps:{entries:["tools/page-design-studio.fixture.html"]},plugins:[{name:'disposable-page-design-dependencies',enforce:'pre',resolveId(source){if(['/lib/supabase.js','/context/AuthContext.jsx','/ProjectSharedAiAction.jsx','/SearchConsole.jsx','/WebsiteDesignDraft.jsx','/WebsiteImagePlacements.jsx'].some(s=>source.endsWith(s)))return stub}},react()],server:{host:'127.0.0.1',port:5397,strictPort:true}})
