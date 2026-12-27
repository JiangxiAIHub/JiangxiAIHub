import assert from "node:assert/strict";
import path from "node:path";

// Freeze semantic and geometric checks rather than merely taking attractive
// screenshots. Uses existing fixture content and the operating system palette.
export async function componentPolish(page, base, width, scheme, out) {
  const faq=page.locator("#faq .faq-item");
  assert.equal(await faq.count(),6);
  assert.deepEqual(await faq.evaluateAll(items=>items.map(e=>e.open)),[true,false,false,false,false,false]);
  const second=faq.nth(1).locator("summary");
  await second.focus();
  await page.keyboard.press("Enter");
  assert.deepEqual(await faq.evaluateAll(items=>items.map(e=>e.open)),[false,true,false,false,false,false]);
  assert.equal(await second.evaluate(e=>document.activeElement===e),true);
  const rows=await faq.evaluateAll(items=>items.map(el=>({h:el.getBoundingClientRect().height,y:el.getBoundingClientRect().top,open:el.open})));
  assert.ok(rows.filter(x=>!x.open).every(x=>x.h<=92),JSON.stringify(rows));
  for(let i=1;i<rows.length;i++) assert.ok(Math.abs(rows[i].y-rows[i-1].y-rows[i-1].h)<=2,"FAQ has empty vertical tracks");
  assert.ok(parseFloat(await second.evaluate(el=>getComputedStyle(el).transitionDuration))<=.01);
  assert.ok(parseFloat(await second.evaluate(el=>getComputedStyle(el,"::after").transitionDuration))<=.01);
  if(out) await page.locator("#faq .container").screenshot({path:path.join(out,`${width}-${scheme}-faq-expanded.png`),animations:"disabled"});
  await page.keyboard.press("Space");
  assert.equal(await faq.nth(1).evaluate(el=>el.open),false);
  await faq.first().locator("summary").focus();await page.keyboard.press("Enter");
  assert.equal(await faq.first().evaluate(el=>el.open),true);
  assert.equal(await faq.first().getByRole("link",{name:"城市发起人"}).getAttribute("href"),"#city");

  const geometry=await page.evaluate(()=>{
    let city=[...document.querySelectorAll(".hero-city-rail > span")].map(el=>{
      const rect=el.getBoundingClientRect(),ico=el.querySelector("svg")?.getBoundingClientRect(),range=document.createRange();
      const texts=[...el.childNodes].filter(n=>n.nodeType===Node.TEXT_NODE&&n.textContent.trim());
      let textRects=texts.flatMap(n=>{range.selectNodeContents(n);return [...range.getClientRects()].filter(r=>r.width>0)});
      return {name:el.textContent.trim(),rows:textRects.length,w:rect.width,h:rect.height,nowrap:getComputedStyle(el).whiteSpace,center:ico&&textRects.length===1?Math.abs((ico.top+ico.bottom-textRects[0].top-textRects[0].bottom)/2):99};
    });
    const stats=document.querySelector(".hero-readout .hero-stats"),note=document.querySelector(".hero-readout .hero-data-note");
    const intro=document.querySelector("#faq .section-sub"),accordion=document.querySelector("#faq .faq-grid");
    const faqIntroGap=accordion.getBoundingClientRect().top-intro.getBoundingClientRect().bottom;
    const footer=document.querySelector(".footer"),icons=[...footer.querySelectorAll(".footer-col h5 > svg")];
    const cvs=document.createElement("canvas");cvs.width=cvs.height=1;const canvas=cvs.getContext("2d",{willReadFrequently:true});
    function lum(cs){canvas.clearRect(0,0,1,1);for(const c of cs){canvas.fillStyle=c;canvas.fillRect(0,0,1,1)}const rgb=[...canvas.getImageData(0,0,1,1).data].slice(0,3).map(c=>(c/=255)<=.04045?c/12.92:((c+.055)/1.055)**2.4);return .2126*rgb[0]+.7152*rgb[1]+.0722*rgb[2]}
    const contrast=el=>{const fg=getComputedStyle(el).color,cs=[];for(let x=el;x;x=x.parentElement)cs.unshift(getComputedStyle(x).backgroundColor);let a=lum(cs),b=lum([...cs,fg]);return (Math.max(a,b)+.05)/(Math.min(a,b)+.05)};
    let iconContrast=icons.map(contrast);let groupText=[...footer.querySelectorAll(".footer-brand p,.footer-col a,.footer-col h5,.footer-disclaimer,.footer-records a")].map(contrast);
    return {city,faqIntroGap,brandDescriptionContrast:contrast(footer.querySelector(".footer-brand p")),brandDescriptionOpacity:getComputedStyle(footer.querySelector(".footer-brand p")).opacity,statsNote:note.getBoundingClientRect().top-stats.getBoundingClientRect().bottom,noteText:note.textContent.trim(),notePos:getComputedStyle(note).position,footerColumns:new Set([...footer.querySelectorAll(".footer-col")].map(e=>Math.round(e.getBoundingClientRect().x))).size,icons:icons.length,iconContrast:Math.min(...iconContrast),textContrast:Math.min(...groupText)};
  });
  assert.deepEqual(geometry.city.map(c=>c.name),["南昌","九江","赣州","宜春","抚州","景德镇"]);
  for(const c of geometry.city) assert.ok(c.rows===1&&c.nowrap==="nowrap"&&c.h<=40&&c.center<=3,JSON.stringify(c));
  assert.ok(geometry.statsNote>=8&&geometry.statsNote<=18,JSON.stringify(geometry));
  assert.equal(geometry.notePos,"static");
  assert.equal(geometry.noteText,"本页整理公开活动与实践资料，不提供商业服务或经营性承诺。");
  assert.equal(geometry.icons,4);
  assert.ok(geometry.brandDescriptionContrast>=4.5&&geometry.brandDescriptionOpacity==="1",JSON.stringify(geometry));
  if(width<=1000) assert.ok(geometry.faqIntroGap>=23&&geometry.faqIntroGap<=32,JSON.stringify(geometry));
  assert.equal(geometry.footerColumns,width<=1000?2:4);
  assert.ok(geometry.iconContrast>=4.5&&geometry.textContrast>=4.5,JSON.stringify(geometry));

  const rosters=page.locator(".partner-roster");
  for(const roster of await rosters.all()){
    assert.equal(await roster.locator(".jx-wordmark-caption").count(),2);
    const hidden=await roster.locator(".jx-wordmark-caption").evaluateAll(els=>els.map(e=>({name:e.textContent.trim(),size:e.getBoundingClientRect().width})));
    assert.deepEqual(hidden.map(e=>e.name),["MiniMax","WaytoAGI"]);
    assert.ok(hidden.every(e=>e.size<=1));
    const a11y=await roster.ariaSnapshot();
    for(const name of ["MiniMax","WaytoAGI","百度秒哒","江西软件职业技术大学","浦光星奕","OPCxCity","D1V"]) assert.ok(a11y.includes(name),a11y);
    assert.equal((a11y.match(/MiniMax/g)||[]).length,1);
    assert.equal((a11y.match(/WaytoAGI/g)||[]).length,1);
    assert.equal(await roster.getByRole("link",{name:"D1V"}).getAttribute("href"),"https://d1v.ai/");
  }
  const icon=page.locator('head link[rel="icon"]');
  assert.equal(await icon.getAttribute("href"),"/favicon.ico?v=community-mark-1");
  assert.equal(await icon.getAttribute("sizes"),"16x16 32x32 48x48");
  assert.equal(await page.locator('head link[rel="apple-touch-icon"]').getAttribute("sizes"),"180x180");
  for(const [url,mime] of [["/favicon.ico","image/"],["/favicon.svg","image/svg+xml"],["/favicon.png","image/png"],["/brand/community-touch.png","image/png"]]){
    const r=await page.request.get(base+url);assert.equal(r.status(),200,url);assert.ok(r.headers()["content-type"].startsWith(mime),r.headers()["content-type"]);
    if(url.endsWith(".ico")){assert.match(r.headers()["content-type"],/image\/(x-icon|vnd\.microsoft\.icon)/);const b=await r.body();assert.equal(b.readUInt16LE(2),1);assert.equal(b.readUInt16LE(4),3);assert.deepEqual([0,1,2].map(i=>[b[6+i*16],b[7+i*16]]),[[16,16],[32,32],[48,48]]);}
  }
  if(out) {
    await page.locator(".hero-readout .hero-data-note").evaluate(e=>e.blur());
    await page.evaluate(()=>document.activeElement?.blur());
    for(const [key,sel] of [["faq","#faq .container"],["footer",".footer"],["hero","header.hero"],["partners",".home-partners"]]){
      await page.locator(sel).screenshot({path:path.join(out,`${width}-${scheme}-refined-${key}.png`),animations:"disabled"});
    }
  }
  // The footer is shared (and the partner identity rules affect both rosters).
  await page.goto(base+"/about");
  assert.equal(await page.locator(".official-partners .jx-wordmark-caption").count(),2);
  assert.equal(await page.locator(".official-partners").getByRole("link",{name:"D1V"}).getAttribute("href"),"https://d1v.ai/");
  assert.equal(await page.locator(".footer-col h5 > svg").count(),4);
  await page.goto(base);
  return {faqIntroGap:geometry.faqIntroGap,brandDescriptionContrast:+geometry.brandDescriptionContrast.toFixed(2),footerIconContrast:+geometry.iconContrast.toFixed(2),footerTextContrast:+geometry.textContrast.toFixed(2),faqRows:rows.length,unbrokenCityNames:geometry.city.length,noteGap:geometry.statsNote};
}
