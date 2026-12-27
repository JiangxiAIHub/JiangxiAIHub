import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { pages } from "./routes.mjs";
import { componentPolish } from "./component-polish.mjs";

// Only local application data and the actual layout engine. Screenshots are an
// optional review artifact, not a substitute for keyboard/contrast assertions.
export async function communityDesign(browser, base, guard) {
  const out = process.env.JX_VISUAL_OUT;
  if (out) await mkdir(out, {recursive:true});
  const metrics=[];
  for (const width of [390,768,1360]) {
    for (const scheme of ["light","dark"]) {
      const ctx = await browser.newContext({viewport:{width,height:850},colorScheme:scheme,reducedMotion:"reduce"});
      await guard(ctx);
      const page=await ctx.newPage();
      const mode=page.getByRole("combobox",{name:"外观"});
      for (const route of [...pages.map(([p])=>p),"/login"]) {
        const r=await page.goto(base+route,{waitUntil:"domcontentloaded"});
        assert.equal(r.status(),route==="/404"?404:200,route);
        await page.evaluate(()=>document.fonts.ready);
        const extra=await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth);
        assert.ok(extra<=1,route+" at "+width+" "+scheme+" overflows "+extra+"px");
      }
      await page.goto(base);
      await page.locator(".home-partners").scrollIntoViewIfNeeded();
      const roster=page.locator(".home-partners .partner-roster");
      assert.equal(await roster.getByRole("listitem").count(),7);
      assert.equal(await roster.getByRole("link",{name:/d1v/i}).getAttribute("href"),"https://d1v.ai/");
      assert.equal(await roster.locator("picture").count(),6);
      assert.equal(await roster.getByText("浦光星奕",{exact:true}).count(),1);
      const marks=roster.locator("img");
      await marks.evaluateAll(imgs=>Promise.all(imgs.map(i=>i.decode())));
      for (const el of await marks.all()) {
        assert.ok(await el.evaluate(i=>new URL(i.currentSrc).origin===location.origin && i.naturalWidth>0));
      }
      const minimax=roster.locator('img[src$="/minimax.webp"]');
      for (const chosen of ["dark","light","system"]) {
        await mode.selectOption(chosen);
        const dark=(chosen==="system"?scheme:chosen)==="dark";
        await page.waitForFunction(([sel,dark])=>document.querySelector(sel).currentSrc.endsWith(dark?"minimax-dark.webp":"minimax.webp"),['.home-partners img[src$="/minimax.webp"]',dark]);
        assert.equal(await minimax.isVisible(),true);
      }
      const components=await componentPolish(page,base,width,scheme,out);
      const paths=page.locator("#join .cta-path");
      assert.equal(await paths.count(),4);
      assert.ok(await page.locator("#join .cta-paths").evaluate(el=>!!(el.compareDocumentPosition(document.querySelector("#join .cta-qr")) & Node.DOCUMENT_POSITION_FOLLOWING)),"Tasks must first precede the resources in the DOM");
      await paths.first().focus();await page.keyboard.press("Tab");assert.ok(await paths.nth(1).evaluate(el=>el===document.activeElement));
      const rows=await page.evaluate(()=>{
        const selectors=["#join .cta-path strong","#join .cta-path p","#join .cta-path em","#join .qr-desc","#city .city-rights li","#city .city-rights strong","#city .city-tags span","#city .btn-primary",".home-partners-copy span",".partner-roster .jx-partner-name"];
        const canvas=document.createElement("canvas").getContext("2d",{willReadFrequently:true});
        function pixel(colors) {canvas.clearRect(0,0,1,1);for (const color of colors){canvas.fillStyle=color;canvas.fillRect(0,0,1,1)}const [r,g,b]=canvas.getImageData(0,0,1,1).data;const rgb=[r,g,b].map(c=>{const v=c/255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4});return .2126*rgb[0]+.7152*rgb[1]+.0722*rgb[2]}
        return selectors.map(sel=>{const el=document.querySelector(sel),colors=[];for(let e=el;e;e=e.parentElement) colors.unshift(getComputedStyle(e).backgroundColor);const bg=pixel(colors),fg=pixel([...colors,getComputedStyle(el).color]);return {sel,contrast:(Math.max(bg,fg)+.05)/(Math.min(bg,fg)+.05)}});
      });
      for (const row of rows) assert.ok(row.contrast>=4.5,`${width}/${scheme} ${row.sel}: ${row.contrast}`);
      metrics.push({width,scheme,routeCount:pages.length+1,...components,minimumContrast:+Math.min(...rows.map(i=>i.contrast)).toFixed(2)});
      if(out) {
        for(const [name,sel] of [["city","#city .city-banner"],["join","#join .container"],["partners",".home-partners"]])await page.locator(sel).screenshot({path:path.join(out,`${width}-${scheme}-${name}.png`),animations:"disabled"});
        await page.goto(base+"/login");await page.screenshot({path:path.join(out,`${width}-${scheme}-login.png`),animations:"disabled"});
      }
      await ctx.close();
    }
  }
  console.log("PASS community appearance:", JSON.stringify(metrics));
}
