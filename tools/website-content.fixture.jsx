import React from 'react'
import {createRoot} from 'react-dom/client'
import PageSeoDetails from '../src/components/PageSeoDetails.jsx'
import WebsitePageDesign from '../src/components/WebsitePageDesign.jsx'
import {project,page} from './website-content.stub.jsx'
const query=new URLSearchParams(location.search)
createRoot(document.getElementById('root')).render(query.get('websiteView')==='designs'?<WebsitePageDesign project={project} page={page} designOnly/>:<PageSeoDetails project={project} page={page} initialArea={query.get('pageArea')||'content'}/>)
