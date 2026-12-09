import {defineConfig} from 'vite'
import react from '@vitejs/plugin-react'
import tailwind from '@tailwindcss/vite'
import path from 'node:path'
const stub=path.resolve('tools/marketing-calendars.stub.js')
export default defineConfig({optimizeDeps:{entries:['tools/marketing-calendars.fixture.html']},plugins:[{name:'disposable-calendar-dependencies',enforce:'pre',resolveId(source){if(['/lib/supabase.js','/data/integrationRepository.js','/data/projectSharedAi.js','/data/marketingCalendarRepository.js','/data/marketingConnectionReadinessRepository.js'].some(s=>source.endsWith(s)))return stub}},react(),tailwind()],server:{host:'127.0.0.1',port:5401,strictPort:true}})
