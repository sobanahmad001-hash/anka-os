import test from 'node:test'
import assert from 'node:assert/strict'
import {articleUrl,pageArticleLinks} from './websitePageArticles.js'

test('only explicit article references are classified, with unique canonical HTTPS URLs',()=>{
 const brief=['Related article: https://example.com','Related article: https://example.com/',
   'Design: https://example.com/post','Related article: javascript:void(0)','Related article: https://user:pass@example.com'].join('\n')
 assert.deepEqual(pageArticleLinks(brief),['https://example.com/'])
 assert.equal(articleUrl('http://example.com/article'),null)
 assert.equal(articleUrl('https://example.com/articles/one#summary'),'https://example.com/articles/one#summary')
})
