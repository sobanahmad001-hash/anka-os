import {defineConfig,normalizePath} from 'vite'
import react from '@vitejs/plugin-react'
import path from 'node:path'
export default defineConfig({cacheDir:'.qa/figma-build-vite',optimizeDeps:{entries:['tools/figma-build.fixture.html']},plugins:[{name:'figma-build-fixture',enforce:'pre',resolveId(source){if(['/lib/supabase.js','/context/AuthContext.jsx'].some(s=>source.endsWith(s)))return normalizePath(path.resolve('tools/figma-build.stub.jsx'))}},react()],server:{host:'127.0.0.1',port:5402,strictPort:true}})
