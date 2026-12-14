import assert from 'node:assert/strict'
import test from 'node:test'
import {readSeoMarkup, reviewSeoObservation, selectSeoPost} from '../../supabase/functions/_shared/pageSeoPublication.js'
import {inspectPageSitemap} from '../../supabase/functions/website-seo-audit/sitemap.js'

const site = 'https://homesentra.com'
const url = site + '/cctv-installation-birmingham/'
const trail = [{url:site+'/',name:'HomeSentra'},{url,name:'CCTV installation'}]
const fields = {title:'CCTV',description:'Home CCTV',canonical:url,indexing:'index',schema:'WebPage',breadcrumbs:'hierarchy'}
const schema = {'@graph':[
  {'@type':'WebPage',url},
  {'@type':'BreadcrumbList',itemListElement:trail.map((p,i)=>({'@type':'ListItem',position:i+1,name:p.name,item:p.url}))}
]}
const markup = '<head><title>CCTV</title><meta name="description" content="Home CCTV"><link rel="canonical" href="'+url+'">'+
  '<script type="application/ld+json">'+JSON.stringify(schema)+'</script></head><body><nav data-anka-breadcrumbs><ol>'+
  trail.map(p=>'<li><a href="'+p.url+'">'+p.name+'</a></li>').join('')+'</ol></nav></body>'
const observed = {state:'observed',status:200,finalUrl:url,title:fields.title,description:fields.description,canonical:url,robots:[]}

test('the saved page and bound origin resolve one published post',()=>{
  const row={post_type:'page',post_status:'publish',path:'/cctv-installation-birmingham',post_id:42,managed_page_id:'p'}
  const page={url,page:'p'}
  assert.equal(selectSeoPost(page,{posts:[row]},site),row)
  assert.throws(()=>selectSeoPost(page,{posts:[row,row]},site))
  assert.throws(()=>selectSeoPost(page,{posts:[row]},'https://other.example'))
  assert.throws(()=>selectSeoPost({...page,page:'other'},{posts:[row]},site))
})
test('verified means the public fields, visible trail and structured data agree',()=>{
  const compare=(html,additional={})=>reviewSeoObservation(url,fields,{...observed,...additional},readSeoMarkup(html),trail)
  assert.equal(compare(markup).state,'verified')
  assert.deepEqual(compare(markup.replace('>CCTV installation</a>','>Other</a>')).mismatches,['breadcrumbs'])
  assert.deepEqual(compare(markup.replace('"position":2','"position":3')).mismatches,['breadcrumbs'])
  assert.deepEqual(compare(markup.replace('"@type":"WebPage"','"@type":"AboutPage"')).mismatches,['schema'])
  assert.deepEqual(compare(markup,{robotsHeader:'noindex'}).mismatches,['indexing'])
  assert.deepEqual(compare(markup.replace('<title>','<title>Duplicated</title><title>')).mismatches,['title'])
  assert.equal(compare(markup,{finalUrl:site+'/another/'}).state,'unavailable')
  const inherited=Object.fromEntries(Object.keys(fields).map(k=>[k,null]))
  assert.equal(reviewSeoObservation(url,inherited,observed,readSeoMarkup(markup),trail).state,'inherited')
})
test('sitemap audit follows the named same-site index and reports actual membership',async()=>{
  const fixture={
    '/robots.txt':'Sitemap: '+site+'/index.xml',
    '/index.xml':'<sitemapindex><sitemap><loc>'+site+'/pages.xml</loc></sitemap></sitemapindex>',
    '/pages.xml':'<urlset><url><loc>'+url+'</loc></url></urlset>'
  }
  const transport={pin:async()=> '192.0.2.5',read:async u=>({status:fixture[u.pathname]?200:404,text:fixture[u.pathname]||''})}
  assert.deepEqual(await inspectPageSitemap(url,transport),{state:'listed',source:site+'/pages.xml',checked:2})
  assert.deepEqual(await inspectPageSitemap(site+'/other/',transport),{state:'not_listed',checked:2})
  fixture['/index.xml']=fixture['/index.xml'].replace(site+'/pages.xml','https://outside.example/map.xml')
  assert.deepEqual(await inspectPageSitemap(url,transport),{state:'partial',checked:1})
  fixture['/robots.txt']='User-agent: *\nDisallow: /index.xml\nSitemap: '+site+'/index.xml'
  assert.deepEqual(await inspectPageSitemap(url,transport),{state:'partial',checked:0})
})
