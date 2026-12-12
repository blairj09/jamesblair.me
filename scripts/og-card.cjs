// Renders images/og-card.png, the link preview card, from the live homepage hero.
// Serve the site locally (python3 -m http.server 8770), then: node scripts/og-card.cjs [url] [out]
const {chromium}=require('playwright');
(async()=>{const b=await chromium.launch();const p=await b.newPage({bypassCSP:true,viewport:{width:1200,height:630},reducedMotion:'reduce'});
await p.addInitScript(()=>{document.addEventListener('DOMContentLoaded',()=>{
 const s=document.createElement('style');s.textContent=`
 .header{position:absolute!important;top:-300px;left:0;right:0} .skip-link{display:none!important} main > :not(.hero), body > footer, .site-footer, .chat-section, section:not(.hero){display:none!important} .hero{position:absolute!important;left:0!important;top:0!important;z-index:0} body{margin:0}
 .hero{margin:0!important;width:1200px!important;max-width:none!important;height:630px!important;min-height:0!important;box-sizing:border-box;padding:84px 80px 64px!important}
 .hero .square-link{display:none!important}
 .hero-bottom p{font-size:26px!important;font-weight:700;letter-spacing:-.035em;max-width:none!important;line-height:1.1}
 .hero-bottom p small{display:block;font-size:17px;font-weight:500;letter-spacing:0;color:var(--citron-ink);margin-top:8px}`;
 document.head.append(s);
 document.querySelector('.hero-bottom p').innerHTML='<span style="display:flex;align-items:center;gap:14px"><span class="wordmark-mark" style="width:46px;height:54px"></span><span>James Blair.<small>jamesblair.me</small></span></span>';
});});
await p.goto(process.argv[2] || 'http://localhost:8770/');await p.waitForTimeout(2500);
await p.screenshot({path:process.argv[3] || 'images/og-card.png'});await b.close()})();
