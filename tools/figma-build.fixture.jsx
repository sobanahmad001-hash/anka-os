import React from 'react'
import {createRoot} from 'react-dom/client'
import WebsiteFigmaBuild from '../src/components/WebsiteFigmaBuild.jsx'
import {project,pages} from './figma-build.stub.jsx'
createRoot(document.getElementById('root')).render(<main style={{maxWidth:1280,margin:'auto',padding:12,fontFamily:'Arial,sans-serif'}}><h1>Disposable Figma website fixture</h1><WebsiteFigmaBuild project={project} pages={pages}/></main>)
