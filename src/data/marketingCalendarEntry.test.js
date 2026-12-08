import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {parse} from '@babel/parser'

test('Marketing Studio calendar route mounts project calendars with scoped actor and repository',()=>{
 const tree=parse(readFileSync(new URL('../apps/MarketingStudio.jsx',import.meta.url),'utf8'),{sourceType:'module',plugins:['jsx']})
 const imports=new Map();const elements=[]
 function walk(node){if(!node||typeof node!=='object')return;if(node.type==='ImportDeclaration')for(const s of node.specifiers)imports.set(s.local.name,node.source.value);if(node.type==='JSXOpeningElement')elements.push(node);for(const value of Object.values(node))if(Array.isArray(value))value.forEach(walk);else if(value&&typeof value==='object')walk(value)}
 walk(tree)
 const calendars=elements.filter(e=>e.name.name==='ProjectMarketingCalendars')
 assert.equal(calendars.length,1)
 assert.equal(imports.get('ProjectMarketingCalendars'),'../components/ProjectMarketingCalendars.jsx')
 assert.equal(elements.some(e=>e.name.name==='MarketingCalendar'),false)
 const props=Object.fromEntries(calendars[0].attributes.filter(a=>a.type==='JSXAttribute').map(a=>[a.name.name,a.value?.expression]))
 assert.equal(props.actorId.name,'userId')
 assert.equal(props.organizationId.name,'activeOrganizationId')
 assert.equal(props.repository.name,'calendar')
 assert.equal(props.signal.name,'requestSignal')
 assert.equal(props.engagement.object.name,'workspace')
})
