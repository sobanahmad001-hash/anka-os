import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const chrome = [process.env.CHROME_BIN, '/usr/bin/google-chrome', '/usr/lib/chromium/chromium']
  .find(path => path && existsSync(path))

test('Advanced records scrolls past pending invitations without locking the Sales desk', {
  skip: !chrome && 'Chrome unavailable'
}, t => {
  const dir = mkdtempSync(join(tmpdir(), 'sales-scroll-'))
  t.after(() => rmSync(dir, {recursive:true, force:true}))
  const css = ['salesAgentDesk', 'salesWork', 'salesWorkspace', 'salesFocus']
    .map(name => readFileSync(new URL('../apps/' + name + '.css', import.meta.url), 'utf8')).join('\n')
  // Match the bounded Layout main and both of its Sales views.
  const file = join(dir, 'scroll.html')
  writeFileSync(file, `<!doctype html><style>
    * { box-sizing: border-box }
    body { margin: 0; overflow: hidden }
    main { height: calc(100dvh - 100px); overflow: hidden auto }
    ${css}
    </style><body><header style="height:100px"></header>
    <main id="main-workspace"><section class="sales-workspace so-admin">
      <details class="so-more" open><summary>Settings &amp; access</summary>
        <details open><summary>Sales team access</summary>
          <label>Contact file <input type="file"></label>
          ${'<p>long-invitation-for-a-sales-team-member@example.invalid</p>'.repeat(50)}
        </details>
        <button id="target">Business permissions</button>
      </details>
    </section></main>
    <script>
      const main = document.querySelector('main')
      main.scrollTop = main.scrollHeight
      const advanced = getComputedStyle(main).overflowY === 'auto' && main.scrollTop > 0 &&
        main.scrollWidth <= main.clientWidth && document.querySelector('#target').getBoundingClientRect().bottom <= innerHeight
      main.innerHTML = '<section class="sales-workspace sf-shell"><aside class="sales-sidebar"></aside><div class="sales-scroll"><div style="height:2000px"></div></div></section>'
      const pane = main.querySelector('.sales-scroll')
      pane.scrollTop = 200
      document.body.dataset.result = !advanced ? 'advanced' : pane.scrollTop === 200 ? 'passed' : 'desk'
    </script></body>`)
  for (const width of [360, 1280]) {
    const html = execFileSync(chrome, ['--headless','--no-sandbox','--disable-gpu','--disable-background-networking',
      '--user-data-dir=' + join(dir,String(width)), '--window-size=' + width + ',780', '--dump-dom',
      pathToFileURL(file).href], {encoding:'utf8',timeout:30000,stdio:['ignore','pipe','pipe']})
    assert.equal(html.match(/<body data-result="([^"]+)"/)?.[1], 'passed', 'Sales scrolling at ' + width + 'px')
  }
})
