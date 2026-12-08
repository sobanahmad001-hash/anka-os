import React from 'react'
import {createRoot} from 'react-dom/client'
import WebsiteDesignCanvas from '../src/components/WebsiteDesignCanvas.jsx'
import {pages,project} from './page-design-studio.stub.jsx'
createRoot(document.getElementById('root')).render(<WebsiteDesignCanvas project={project} pages={pages} onManageInventory={()=>{}}/>)
