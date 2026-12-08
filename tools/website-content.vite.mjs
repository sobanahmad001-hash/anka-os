import {defineConfig} from 'vite'
import react from '@vitejs/plugin-react'
import path from 'node:path'
const stub=path.resolve('tools/website-content.stub.jsx')
export default defineConfig({optimizeDeps:{entries:['tools/website-content.fixture.html']},plugins:[{name:'content-fixture',enforce:'pre',resolveId(source){if(['/lib/supabase.js','/context/AuthContext.jsx','/ProjectSharedAiAction.jsx','/SearchConsole.jsx','/WebsiteDesignDraft.jsx','/WebsiteImagePlacements.jsx','/ProjectFigma.jsx','/ProjectDrive.jsx','/MoodboardImageReceipts.jsx','/HomepageFigmaPreviews.jsx','/WebsitePageHealth.jsx','/KeywordAssessment.jsx','/GoogleIndexInspection.jsx','/WebsiteSchemaReview.jsx','/WebsitePageArticleLinks.jsx','/WebsitePageResearch.jsx'].some(s=>source.endsWith(s)))return stub}},react()],server:{host:'127.0.0.1',port:5398,strictPort:true}})
