// Network only. Never cache records, intercept API requests or queue writes.
self.addEventListener('fetch', event => {
  const {request} = event
  if (request.method !== 'GET' || request.mode !== 'navigate') return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin || !['/sphere/sales','/sphere/sales/'].includes(url.pathname)) return
  event.respondWith(fetch(request).catch(() => new Response(`<!doctype html>
    <html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <title>Anka Sales</title>
    <style>body{font:1rem/1.5 system-ui;color:#142341;margin:16vh auto;padding:24px;max-width:26rem}
    a{display:inline-block;padding:12px 20px;background:#235aea;color:white;border-radius:10px;text-decoration:none}</style>
    <main><h1>Anka Sales</h1><p>We couldn’t connect. Check your internet connection to open Sales.</p>
    <a href="/sphere/sales">Try again</a></main></html>`, {
    headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'}
  })))
})
