import '../src/index.css'
import React,{useMemo,useState} from 'react'
import {createRoot} from 'react-dom/client'
import {BrowserRouter} from 'react-router-dom'
import ProjectMarketingCalendars from '../src/components/ProjectMarketingCalendars.jsx'
import {read} from './marketing-calendars.stub.js'
function Fixture(){const [project,setProject]=useState('pilot'),[revision,setRevision]=useState(0);const engagement=useMemo(()=>({id:'eng-'+project,project_id:project,organization_id:'org',name:'Fixture project'}),[project]);const repository=useMemo(()=>({load:async()=>({timezone:'UTC',owners:[],channels:[],statuses:[],entries:read(project).activities.map(a=>({id:a.record_kind+':'+a.record_id,recordKind:a.record_kind,recordId:a.record_id,rowVersion:a.row_version,title:a.title,plannedDate:a.publish_date,endDate:a.publish_date,channels:[],engagementId:engagement.id,ownerId:'',ownerLabel:'Unassigned',calendarState:'planned',href:'/work/'+a.record_id}))})}),[project,engagement]);return <BrowserRouter><button onClick={()=>setProject(p=>p==='pilot'?'other':'pilot')}>Switch fixture project</button><button onClick={()=>{window.fixture.readonly=!window.fixture.readonly;setRevision(x=>x+1)}}>Toggle fixture read-only</button><ProjectMarketingCalendars key={project+revision} actorId="actor" organizationId="org" engagement={engagement} repository={repository}/></BrowserRouter>}
createRoot(document.getElementById('root')).render(<Fixture/>);
