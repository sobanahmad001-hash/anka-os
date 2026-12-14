import {build} from 'esbuild'
import {mkdir,writeFile,readFile} from 'node:fs/promises'
import {pathToFileURL} from 'node:url'
import {resolve} from 'node:path'
import assert from 'node:assert/strict'
await mkdir('outputs',{recursive:true})
const entry=`import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';import Download from './src/components/WordPressConnectorDownload.jsx';export const render=(release)=>renderToStaticMarkup(React.createElement(Download,{release}));`
const target=resolve('outputs/wordpress-connector-view-check.mjs')
await build({stdin:{contents:entry,resolveDir:process.cwd(),loader:'jsx'},outfile:target,bundle:true,packages:'external',platform:'node',format:'esm',jsx:'automatic',define:{'import.meta.env':'{}'}})
const {render}=await import(pathToFileURL(target))
const missing=render(null),configured=render({version:'1.0.0',url:'https://downloads.example.com/anka/v1.0.0/anka-connector.zip'})
assert.match(configured,/Download Anka WordPress Connector v1\.0\.0/);assert.match(configured,/Upload Plugin/);assert.match(configured,/Activate Plugin/);assert.match(configured,/rel="noopener noreferrer"/)
assert.match(missing,/not available/);assert.match(missing,/Anka administrator/);assert.doesNotMatch(missing,/<a\s/)
for(const html of [configured,missing])assert.doesNotMatch(html,/FIXTURE-ONLY|SIGNING_JWK|application_password/)
const setup=await readFile('src/components/ProjectWordPressSetup.jsx','utf8');assert.match(setup,/<WordPressConnectorDownload\s*\/>/)
await writeFile('outputs/wordpress-connector-download-views.html','<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><title>Connector setup view checks</title><style>body{font:16px system-ui;max-width:700px;margin:24px auto;padding:16px}section{border:1px solid #ddd;padding:16px;margin-bottom:24px}li{margin:8px 0}a{display:inline-block;overflow-wrap:anywhere}</style><h1>Local sample views (example URL only)</h1><h2>Configured</h2>'+configured+'<h2>Unconfigured</h2>'+missing)
console.log('PASS configured and unconfigured rendered component views; no fixture or private-key links')
