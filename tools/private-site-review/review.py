"""Browser checks for an isolated, authenticated WordPress preview or local fixture."""
import argparse
import json
import os
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright
from PIL import Image, ImageChops

WIDTHS = (320, 360, 390, 430, 768, 834, 1024, 1280, 1440, 1920, 3840)
ROOT = Path(__file__).resolve().parents[2]
CHECKS = r"""expected => {
 const issues = []
 const flag=(component,expected,observed)=>issues.push({component,expected,observed})
 const all=s=>[...document.querySelectorAll(s)]
 const shown=n=>!!(n.offsetHeight && n.offsetWidth && n.getClientRects().length)
 const visible=s=>all(s).filter(shown)
 const headings=visible('h1')
 if(headings.length!==1)flag('heading',1,headings.length)
 if(document.documentElement.scrollWidth>innerWidth+2)flag('layout',innerWidth,document.documentElement.scrollWidth)
 for(const n of visible('h1,h2,p')){
  const b=n.getBoundingClientRect()
  if(n.scrollWidth>n.clientWidth+2||n.scrollHeight>n.clientHeight+2||b.left< -2||b.right>innerWidth+2)
    flag('clipping','fully visible',n.tagName+' '+n.textContent.slice(0,36))
 }
 for(const n of visible('img')){
  if(!n.hasAttribute('alt'))flag('image','alt attribute','missing')
  if(!n.naturalWidth||n.naturalWidth+1<n.clientWidth)flag('image','full resolution',n.naturalWidth)
 }
 for(const n of visible('button,a,input,select,textarea')){
  if(!(n.innerText||n.getAttribute('aria-label')||n.labels?.length||n.querySelector('img[alt]')))flag('accessible name','label',n.tagName)
 }
 for(const n of visible('a')){
  const href=n.getAttribute('href')
  if(!href||(!href.startsWith('#')&&!/^https?:$|^mailto:$|^tel:$/.test(n.protocol))||href==='#'||(href.startsWith('#')&&!document.getElementById(href.slice(1))))
    flag('link','valid destination',href)
 }
 for(const dest of expected.links||[])if(!visible('a').some(n=>n.getAttribute('href')===dest))flag('CTA',dest,'missing')
 for(const [key,actual] of Object.entries({title:document.title,description:document.querySelector('meta[name=description]')?.content,canonical:document.querySelector('link[rel=canonical]')?.href})){
   if(!actual||expected[key]!==actual)flag(key,expected[key],actual||'missing')
 }
 for(const n of all('script[type="application/ld+json"]')){
   try{JSON.parse(n.textContent)}catch{flag('schema','valid JSON-LD','invalid')}
 }
 for(const f of document.fonts)if(f.status==='error')flag('font',f.family,'load failed')
 const chosen=innerWidth<=expected.mobileMax?'mobile':'desktop'
 const frame=expected[chosen]
 if(!visible('[data-figma-node]').some(n=>n.dataset.figmaNode===frame))flag('frame',frame,chosen+' selection missing')
 for(const e of window.ankaReviewErrors||[])flag('motion',e.root,e.reason)
 for(const id of expected.effects||[])if(!document.getElementById(id)?.dataset.motion)flag('motion',id,'not loaded')
 return issues
}"""

def compare(actual, reference):
    with Image.open(actual) as a, Image.open(reference) as b:
        if a.size != b.size:
            return 1.0
        pixels = ImageChops.difference(a.convert('RGB'), b.convert('RGB')).convert('L')
        return sum(pixels.histogram()[17:]) / (a.width * a.height)

def launch(playwright):
    path = os.getenv('REVIEW_CHROMIUM')
    return playwright.chromium.launch(executable_path=path or None,args=['--disable-gpu','--disable-dev-shm-usage','--disable-software-rasterizer'])

def behavior(page):
    findings = []
    for root in page.locator('[data-motion]').all():
        if not root.is_visible():
            continue
        root.scroll_into_view_if_needed()
        kind = root.get_attribute('data-motion')
        if kind == 'capabilities':
            buttons = root.locator('[aria-controls]').all()
            if len(buttons) != 5:
                findings.append(('capabilities','5 controls',len(buttons)))
            for i,b in enumerate(buttons):
                if page.evaluate('matchMedia("(hover:none)").matches'):
                    b.tap()
                else:
                    b.focus()
                    b.press('Enter')
                if root.get_attribute('data-state') != str(i) or b.get_attribute('aria-pressed')!='true':
                    findings.append((kind,i,'wrong selected panel'))
        elif kind == 'faq':
            for summary in root.locator('details > summary').all():
                summary.press('Enter')
                if not summary.evaluate('s=>s.parentNode.open'):
                    findings.append((kind,'opened','closed'))
                summary.press('Enter')
        elif kind in ('case','workspace'):
            if kind=='case':
                root.hover()
            before = root.get_attribute('data-state')
            page.wait_for_timeout(1500)
            if before == root.get_attribute('data-state'):
                findings.append((kind,'next state','frozen'))
        else:
            page.wait_for_timeout(90)
            sample='n=>n.getAnimations({subtree:true}).map(a=>a.currentTime)'
            before=root.evaluate(sample)
            page.wait_for_timeout(260)
            if not before or before == root.evaluate(sample):
                findings.append((kind,'animation progressing','frozen'))
    return [dict(zip(('component','expected','observed'),row)) for row in findings]

def review(spec, output, storage):
    origin = spec['staging']
    parsed = urlsplit(origin)
    if (parsed.scheme!='https' or origin!='https://'+str(parsed.hostname) or
        urlsplit(spec['url']).netloc!=parsed.hostname or not spec['url'].startswith(origin+'/') or
        urlsplit(spec['canonical']).hostname==parsed.hostname):
        raise ValueError('Use a separate HTTPS staging origin with an exact preview URL')
    output.mkdir(mode=0o700, parents=True, exist_ok=False)
    findings=[]
    with sync_playwright() as p:
        browser=launch(p)
        for width in WIDTHS:
            capture=width in (390,1440)
            ctx=browser.new_context(viewport={'width':width,'height':900},has_touch=width<=430,
                device_scale_factor=2 if width==430 else 1,storage_state=storage,service_workers='block',
                record_video_dir=output if capture else None)
            ctx.route('**/*',lambda route:route.continue_() if route.request.method in ('GET','HEAD')
                      and route.request.url.startswith(origin+'/') else route.abort())
            page=ctx.new_page()
            res=page.goto(spec['url'],wait_until='load')
            if not res or not res.ok or page.url!=spec['url'] or 'noindex' not in (
                res.headers.get('x-robots-tag','')+' '+page.evaluate("document.querySelector('meta[name=robots]')?.content || ''")).lower():
                raise RuntimeError('Unexpected preview, redirect or missing noindex')
            page.evaluate('document.fonts.ready')
            page.evaluate("Promise.all([...document.images].map(i=>{i.loading='eager';return i.decode().catch(()=>{})}))")
            issues=page.evaluate(CHECKS,spec)
            image=output/f'{width}.png'
            page.screenshot(path=image,full_page=True,animations='disabled')
            ref=spec.get('frames',{}).get(str(width))
            if ref:
                ratio=compare(image,ref)
                if ratio>0.01:
                    issues.append(dict(component='visual',expected='≤1% changed pixels',observed=ratio))
            elif width in (390,768,1024,1440,1920):
                issues.append(dict(component='visual',expected='approved screenshot',observed='missing'))
            if capture:
                issues.extend(behavior(page))
                page.emulate_media(reduced_motion='reduce')
                page.wait_for_timeout(300)
                if page.evaluate("[...document.querySelectorAll('[data-motion]')].some(n=>n.getAnimations({subtree:true}).some(a=>a.playState==='running'))"):
                    issues.append(dict(component='reduced motion',expected='paused',observed='running'))
            ctx.close()
            findings.extend(dict(width=width,**issue) for issue in issues)
            (output/'findings.json').write_text(json.dumps(dict(source=spec['version'],issues=findings,
                checked_through=width,manual=['real phone','forms and one test receipt','design and motion acceptance']),indent=2))
        browser.close()
    return bool(findings)

if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('spec',type=Path)
    parser.add_argument('output',type=Path)
    parser.add_argument('--storage',required=True)
    args=parser.parse_args()
    raise SystemExit(review(json.loads(args.spec.read_text()),args.output,args.storage))
