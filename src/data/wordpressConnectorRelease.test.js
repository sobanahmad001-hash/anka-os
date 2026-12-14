import test from 'node:test'
import assert from 'node:assert/strict'
import {wordpressConnectorRelease} from './wordpressConnectorRelease.js'
const valid={VITE_WORDPRESS_CONNECTOR_VERSION:'1.0.0',VITE_WORDPRESS_CONNECTOR_DOWNLOAD_URL:'https://downloads.example.com/anka/v1.0.0/anka-connector.zip'}
test('public versioned operator release accepted without secret fields',()=>assert.deepEqual(wordpressConnectorRelease({...valid,WORDPRESS_PAIRING_SIGNING_JWK:'private-never-read'}),{version:'1.0.0',url:valid.VITE_WORDPRESS_CONNECTOR_DOWNLOAD_URL}))
test('absent, fixture, unversioned or unsafe downloads stay unavailable',()=>{
 assert.equal(wordpressConnectorRelease(),null)
 for(const url of ['', 'http://downloads.example.com/1.0.0.zip','https://user:password@downloads.example.com/1.0.0.zip','https://downloads.example.com/1.0.0.zip?secret=value','https://downloads.example.com/latest.zip','https://downloads.example.com/1.0.0/FIXTURE-ONLY.zip','https://downloads.example.com/1.0.0/%66ixture.zip','https://downloads.example.test/1.0.0.zip','javascript:alert(1)'])assert.equal(wordpressConnectorRelease({...valid,VITE_WORDPRESS_CONNECTOR_DOWNLOAD_URL:url}),null,url)
 assert.equal(wordpressConnectorRelease({...valid,VITE_WORDPRESS_CONNECTOR_VERSION:'latest'}),null)
})
