import {useEffect, useRef, useState} from 'react'

function standalone() {
  return navigator.standalone === true || window.matchMedia('(display-mode: standalone)').matches
}

// One prompt shared between the desktop navigation and mobile drawer.
export function useSalesInstall(drawer) {
  const prompt = useRef(null)
  const help = useRef(null)
  const [installed, setInstalled] = useState(standalone)
  const [pending, setPending] = useState(false)

  useEffect(() => {
    function offer(event) {
      event.preventDefault()
      prompt.current = event
    }
    function complete() {
      prompt.current = null
      setInstalled(true)
    }
    window.addEventListener('beforeinstallprompt', offer)
    window.addEventListener('appinstalled', complete)

    // Sales shares an origin and React shell with other Anka workspaces.
    const previousTitle = document.title
    document.title = 'Anka Sales'
    const metadata = [
      ['link', {rel:'manifest', href:'/sales.webmanifest'}],
      ['link', {rel:'apple-touch-icon', sizes:'180x180', href:'/sales/apple-touch-icon.png'}],
      ['meta', {name:'apple-mobile-web-app-title', content:'Anka Sales'}],
      ['meta', {name:'apple-mobile-web-app-capable', content:'yes'}],
      ['meta', {name:'mobile-web-app-capable', content:'yes'}],
      ['meta', {name:'theme-color', content:'#235aea'}],
    ].map(([tag, attributes]) => {
      const element = document.createElement(tag)
      for (const [name,value] of Object.entries(attributes)) element.setAttribute(name,value)
      document.head.append(element)
      return element
    })
    if (import.meta.env.PROD && 'serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sphere/sales-sw.js', {scope:'/sphere/sales'})
        .catch(() => { /* Keep the online workspace usable when workers are blocked. */ })
    }
    return () => {
      window.removeEventListener('beforeinstallprompt', offer)
      window.removeEventListener('appinstalled', complete)
      metadata.forEach(element => element.remove())
      document.title = previousTitle
      prompt.current = null
    }
  }, [])

  async function install() {
    drawer.current?.close()
    const event = prompt.current
    if (!event) return help.current?.showModal()
    prompt.current = null
    setPending(true)
    try {
      await event.prompt()
      await event.userChoice
    } catch {
      help.current?.showModal()
    } finally {
      setPending(false)
    }
  }

  if (installed) return {}
  const apple = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  return {
    button: <button type="button" onClick={install} disabled={pending}>
      <svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <path d="M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5"/>
      </svg>Install app
    </button>,
    instructions: <dialog ref={help} aria-labelledby="sales-install-title"
      className="m-auto w-88 max-w-[92vw] rounded-2xl bg-white p-6 text-slate-900 shadow-xl backdrop:bg-slate-950/45">
      <img src="/sales/icon-192.png" alt="" width="48" height="48" className="mb-3 rounded-xl border border-slate-200"/>
      <h2 id="sales-install-title" className="text-xl font-semibold">Install Anka Sales</h2>
      <p className="mt-3">{apple
        ? <>In Safari, tap <b>Share</b> and choose <b>Add to Home Screen</b>. Turn on <b>Open as Web App</b> if shown, then tap <b>Add</b>.</>
        : /Android/.test(navigator.userAgent)
          ? <>In Chrome, open the <b>⋮</b> menu and choose <b>Add to Home screen</b> or <b>Install app</b>. Confirm the prompt.</>
          : <>Open the Chrome or Edge menu and choose the option to install this site as an app, if available.</>}
      </p>
      <p className="mt-3 text-sm text-slate-600">Sales needs an internet connection for calls and CRM updates.</p>
      <button type="button" className="mt-5 min-h-11 w-full rounded-lg bg-blue-700 font-semibold text-white" onClick={() => help.current.close()}>Done</button>
    </dialog>
  }
}
