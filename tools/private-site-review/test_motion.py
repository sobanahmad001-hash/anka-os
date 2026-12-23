import json
import unittest
from review import ROOT,launch,sync_playwright,CHECKS,behavior
SPEC=dict(desktop='10:1',mobile='20:1',mobileMax=767,title='Test',description='Private preview',
 canonical='https://example.test/',links=['#contact'],effects=['anka-layer-1'])
HTML="""<!doctype html><title>Test</title><meta name="description" content="Private preview">
<link rel="canonical" href="https://example.test/">
<style>.mobile{display:none}@media(max-width:767px){.desktop{display:none}.mobile{display:block}}
section{position:relative;height:56px}.panel{position:absolute;top:22px;left:10px}</style>
<h1>Editable title</h1><div class="desktop" data-figma-node="10:1">Desktop</div>
<div class="mobile" data-figma-node="20:1">Mobile</div><a href="#contact">Contact</a>
<section id="anka-layer-1"><svg width="260" height="42"><path data-journey d="M0 20Q100 0 240 25" fill="none" stroke="blue" stroke-dasharray="2 3"/>
<circle id="anka-layer-2" r="4"/></svg></section><div id="contact">Contact</div>"""
def fixture(page):
    html=HTML
    config=[dict(root=1,kind='journey',items=[2])]
    for n,(kind,count) in enumerate([('capabilities',5),('case',3),('workspace',7),('faq',2),('footer',9),('marquee',2),('orbit',2),('trails',6)]):
        root=100+n*100
        items=list(range(root+1,root+count+1))
        buttons=list(range(11,16)) if n==0 else []
        config.append(dict(root=root,kind=kind,items=items,buttons=buttons))
        html+=f'<section tabindex="0" id="anka-layer-{root}">'
        for b in buttons:
            html+=f'<button id="anka-layer-{b}">{b}</button>'
        for i in items:
            if kind=='faq':
                html+=f'<details id="anka-layer-{i}"><summary>Question</summary>Answer</details>'
            else:
                html+=f'<span class="panel" id="anka-layer-{i}">{i}</span>'
        html+='</section>'
    page.set_content(html)
    page.evaluate('nodes=>window.ankaReviewNodes=nodes',config)
    page.add_script_tag(path=str(ROOT/'wordpress/anka-motion-review/motion.js'))
    page.wait_for_timeout(150)

class Motion(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.p=sync_playwright().start()
        cls.browser=launch(cls.p)
    @classmethod
    def tearDownClass(cls):
        cls.browser.close()
        cls.p.stop()
    def test_responsive_and_seeded_faults(self):
        from review import WIDTHS
        page=self.browser.new_page()
        fixture(page)
        for width in WIDTHS:
            page.set_viewport_size(dict(width=width,height=900))
            self.assertEqual(page.evaluate(CHECKS,SPEC),[],width)
        page.set_viewport_size(dict(width=390,height=900))
        page.evaluate("""() => {
         document.querySelector('a').href='#missing'
         document.querySelector('h1').style.cssText='width:12px;white-space:nowrap;overflow:hidden'
         document.querySelector('.mobile').dataset.figmaNode='wrong'
         document.getAnimations().forEach(a=>a.pause())
        }""")
        failures=page.evaluate(CHECKS,SPEC)+behavior(page)
        self.assertTrue({'frame','link','clipping','journey'}<={e['component'] for e in failures},failures)
        page.close()
    def test_selection_timing_reset_and_reduced_motion(self):
        for touch in (False,True):
            page=self.browser.new_page(has_touch=touch,viewport=dict(width=390 if touch else 1440,height=900))
            fixture(page)
            self.assertEqual(behavior(page),[])
            if not touch:
                page.mouse.move(0,0)
                self.assertEqual(page.locator('#anka-layer-200').get_attribute('data-state'),'0')
            page.emulate_media(reduced_motion='reduce')
            page.wait_for_timeout(350)
            self.assertTrue(page.evaluate("document.getAnimations().every(a=>a.playState==='paused')"))
            page.close()
if __name__=='__main__':
    unittest.main()
