import {readFile,mkdir,writeFile,readdir} from 'node:fs/promises'
import {resolve,join,dirname} from 'node:path'
import {fileURLToPath} from 'node:url'
import {zipSync} from 'fflate'
const root=resolve(dirname(fileURLToPath(import.meta.url)),'..')
const key=process.env.ANKA_PAIRING_PUBLIC_KEY
if(!key||!/^[A-Za-z0-9+/]{43}=$/.test(key)||Buffer.from(key,'base64').length!==32)throw Error('Provide the installation Ed25519 public key as ANKA_PAIRING_PUBLIC_KEY (base64). Never provide the private signing key to this build.')
const out=resolve(process.argv[2]||join(root,'outputs','anka-connector.zip'))
const files={}
async function collect(folder,prefix){for(const entry of await readdir(folder,{withFileTypes:true})){if(entry.isSymbolicLink())throw Error('Package symlink denied');const src=join(folder,entry.name),name=prefix+'/'+entry.name;if(entry.isDirectory())await collect(src,name);else if(entry.name!=='trusted-client.php')files[name]=new Uint8Array(await readFile(src))}}
files['anka-connector/anka-connector.php']=new Uint8Array(await readFile(join(root,'wordpress/anka-connector/anka-connector.php')))
for(const name of ['anka-pairing','anka-staging','anka-publication','anka-drafts']){
 await collect(join(root,'wordpress',name),'anka-connector/'+name)
 const entry='anka-connector/'+name+'/'+name+'.php'
 if(!files[entry])throw Error('Required receiver entry missing: '+entry)
 // The WordPress ZIP installer picks its activation link from every discovered
 // plugin header, including those one level down. Bundle standalone receivers
 // as internal modules so the upload screen selects only the combined entry.
 const source=new TextDecoder().decode(files[entry])
 files[entry]=new TextEncoder().encode(source.replace(/^(\s*\*\s*)Plugin Name:/m,'$1Module Name:'))
}
for(const name of ['anka-drafts/anka-drafts.php','anka-drafts/paired-draft.php','anka-publication/anka-publication.php','anka-pairing/anka-pairing.php','anka-staging/anka-staging.php'])if(!files['anka-connector/'+name])throw Error('Required connector entry missing: '+name)
files['anka-connector/anka-pairing/trusted-client.php']=new TextEncoder().encode("<?php\n// Installation public verification key; not a secret.\nreturn '"+key+"';\n")
await mkdir(dirname(out),{recursive:true});await writeFile(out,zipSync(Object.fromEntries(Object.entries(files).sort(([a],[b])=>a<b?-1:a>b?1:0)),{mtime:new Date(2000,0,1)}));console.log('Built '+out+' ('+Object.keys(files).length+' files). Public trust key embedded; no private key.')
