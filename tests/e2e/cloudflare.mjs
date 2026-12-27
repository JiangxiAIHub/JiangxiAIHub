import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { chromium } from "playwright";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import { randomUUID, createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { openDatabase } from "../../apps/api/src/db.mjs";
import { createApp } from "../../apps/api/src/app.mjs";
import { collectAssets, importContent, LOCAL_ONLY_ASSETS } from "../../apps/api/src/content/index.mjs";
import { setRoleByEmail } from "../../apps/api/src/auth/roles.mjs";
import { fixtureEnv, provider } from "./provider.mjs";
import { pages } from "./routes.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const tooling = createRequire(new URL("../../cloudflare/package.json", import.meta.url));
const { Miniflare, convertV4MiniflareOptions } = await import(pathToFileURL(tooling.resolve("miniflare")).href);
const { build } = await import(pathToFileURL(tooling.resolve("esbuild")).href);
const output = join(root,"cloudflare/.cloudflare/output/v1/workers/default");
const origin = "https://jiangxiai.d1v.ai";
const runtimeOptions = (entry, extra = {}) => convertV4MiniflareOptions({
  modules: true, scriptPath: entry, modulesRoot: dirname(entry),
  compatibilityDate: "2026-12-26", compatibilityFlags: ["nodejs_compat"],
  // Simulate the exact asset-first runtime, with API routes Worker-first.
  assets: { directory:join(output,"assets"), binding:"ASSETS",
    run_worker_first:["/api/*"], routerConfig:{has_user_worker:true},
    assetConfig:{html_handling:"none",not_found_handling:"none"} },
  ...extra,
});
const digest = value => createHash("sha256").update(value).digest("hex");
const temp = await mkdtemp(join(tmpdir(),"jx-workerd-"));
let real, worker, db;
try {
  // Exact deployed module. No configured credentials; no network or DB fallback.
  real = new Miniflare(runtimeOptions(join(output,"bundle/index.js"), {
    bindings: { PUBLIC_ORIGIN:origin },
  }));
  assert.equal((await real.dispatchFetch(origin+"/api/health")).status,503);
  assert.equal((await real.dispatchFetch(origin+"/")).status,503);
  const css = await real.dispatchFetch(origin+"/styles.css");
  assert.equal(css.status,200);
  assert.equal(digest(Buffer.from(await css.arrayBuffer())),
    digest(await readFile(join(root,"apps/web/public/styles.css"))));
  for (const [file,mime] of [["favicon.ico",/image\/(x-icon|vnd\.microsoft\.icon)/],["brand/community-touch.png",/image\/png/]]) {
    const res=await real.dispatchFetch(origin+"/"+file+"?v=community-mark-1");
    assert.equal(res.status,200,file);
    assert.match(res.headers.get("content-type"),mime,file);
    assert.equal(digest(Buffer.from(await res.arrayBuffer())),digest(await readFile(join(root,"apps/web/public",file))),file);
  }

  assert.equal((await real.dispatchFetch(origin+"/brand/community-mark.webp")).status,200);
  await real.dispose(); real=null;

  // Build a separate test-only module with the exact same production handler
  // and real app/SSR code. SQLite and provider boundaries exist only in test.
  const fixtureBundle=join(temp,"index.mjs");
  await build({
    absWorkingDir:root, entryPoints:["tests/e2e/cloudflare-fixture-entry.mjs"],
    outfile:fixtureBundle, bundle:true, platform:"node", format:"esm",
    target:"es2022", conditions:["worker","workerd"],
    alias:{"@remix-run/node":"@remix-run/server-runtime"},
    banner:{js:'import { createRequire as __jxCreateRequire } from "node:module"; const require=__jxCreateRequire(import.meta.url);'},
    logLevel:"warning",
  });
  db=await openDatabase({DATABASE_PATH:":memory:"});
  const mock=await provider();
  await createApp({db,env:{...fixtureEnv,PUBLIC_ORIGIN:origin},fetchImpl:mock.fetchImpl});
  const adminEmail="admin@example.test";
  await setRoleByEmail(db,adminEmail,"admin",{provision:true});
  const assets=await collectAssets({rootDir:root});
  const manifest=JSON.parse(await readFile(join(root,"apps/api/content/public-pages.json"),"utf8"));
  const mediaMap={version:1,assets:[]};
  for(const asset of assets){
    if(LOCAL_ONLY_ASSETS.has(asset.path)) continue;
    const fileId="fixture-"+asset.sha256;
    mock.media.set(fileId,{bytes:await readFile(join(root,asset.path.slice(1))),mime:asset.mime});
    mediaMap.assets.push({path:asset.path,sha256:asset.sha256,size:asset.size,
      mediaType:asset.mime,fileId,url:"https://storage.d1v.ai/public/files/"+fileId});
  }
  await importContent({db,manifest,assets,mediaMap});
  const sessionIds=new Set(), txs=new Map();
  let opened=0,closed=0,parallelPeak=0;
  const navBench = process.env.NAV_BENCH === "1";
  let trips = 0, injectLatency = navBench;
  const fixtureDB = async req => {
    const input=await req.json();
    if(injectLatency && !["open","close"].includes(input.op)){
      trips++; await new Promise(resolve=>setTimeout(resolve,40));
    }
    try {
      if(input.op==="open"){
        const id=randomUUID();sessionIds.add(id);opened++;
        parallelPeak=Math.max(parallelPeak,sessionIds.size);
        return Response.json({value:id});
      }
      assert.ok(sessionIds.has(input.session),"No cross-request/reused connection");
      if(input.op==="close"){
        assert.ok(![...txs.values()].some(t=>t.session===input.session));
        sessionIds.delete(input.session);closed++;return Response.json({value:null});
      }
      if(input.op==="begin"){
        const id=randomUUID();let ready,done;
        const gate=new Promise(resolve=>{done=resolve});
        const started=new Promise(resolve=>{ready=resolve});
        const pending=db.transaction(async tx=>{
          txs.set(id,{tx,done,session:input.session});ready();
          if(await gate==="rollback") throw Error("fixture rollback");
        }).catch(error=>{if(error.message!=="fixture rollback")throw error});
        await started;txs.get(id).pending=pending;return Response.json({value:id});
      }
      const active=input.tx?txs.get(input.tx):null;
      if(input.tx)assert.equal(active?.session,input.session);
      if(input.op==="commit"||input.op==="rollback"){
        active.done(input.op);await active.pending;txs.delete(input.tx);
        return Response.json({value:null});
      }
      const connection=active?.tx||db;
      // Worker's request handling must never auto-run any migration or DDL.
      assert.doesNotMatch(input.sql,/^\s*(?:CREATE|ALTER|DROP)\s/i);
      assert.notEqual(input.op,"exec","Worker must not auto-execute schema/DDL");
      const value=await connection.prepare(input.sql)[input.op](...(input.args||[]));
      return Response.json({value});
    }catch(error){
      console.error("fixture database boundary rejected operation:",error.message);
      return Response.json({error:"fixture_db"},{status:500});
    }
  };
  const fixtureProvider=async req=>{
    try {
      return await mock.fetchImpl(req.url,{
        method:req.method,headers:req.headers,
        ...(req.body?{body:await req.text()}:{}),
      });
    } catch {
      return new Response("fixture provider rejected",{status:502});
    }
  };
  const mapJSON=JSON.stringify(mediaMap);
  const parts=mapJSON.match(/.{1,3500}/gs);
  const bindings={...fixtureEnv,PUBLIC_ORIGIN:origin,DATABASE_URL:"postgres://synthetic:synthetic@fixture.neon.tech/db",
    D1V_OAUTH_ISSUER:"https://api.d1v.ai",MEDIA_DELIVERY:"proxy",REQUIRE_D1V_STORAGE:"1",
    EDITORIAL_MEDIA_MAP_JSON_PART_COUNT:String(parts.length),
    ...Object.fromEntries(parts.map((part,i)=>["EDITORIAL_MEDIA_MAP_JSON_PART_"+(i+1),part])),
  };
  const options=(extra={})=>runtimeOptions(fixtureBundle,{
    bindings:{...bindings,...extra},
    serviceBindings:{FIXTURE_DB:fixtureDB,FIXTURE_PROVIDER:fixtureProvider},
  });
  worker=new Miniflare(options());
  const req=(path,options={})=>worker.dispatchFetch(new URL(path,origin).href,options);
  if(navBench) {
    const {measureNavigation}=await import("./nav-performance.mjs");
    // Scope database counters to loaders: images are unrelated to route commit.
    const values=await measureNavigation({ worker,origin,tripCount:()=>trips,
      legacy:process.env.NAV_BASELINE==="1", rounds:3 });
    console.log("NAV_BENCH_40MS", JSON.stringify(values)); injectLatency=false;
  }
  assert.equal((await req("/api/health")).status,200);
  assert.deepEqual(await (await req("/api/auth/options")).json(),{d1v:false,email:true});
  assert.notEqual((await req("/api/auth/d1v/start")).status,303);
  const disabledLogin=await req("/login");
  assert.equal(disabledLogin.status,200);
  const disabledHTML=await disabledLogin.text();
  assert.doesNotMatch(disabledHTML,/href="\/api\/auth\/d1v\/start/);
  assert.match(disabledHTML,/id="jx-email"/);
  assert.match(disabledLogin.headers.get("cache-control"),/no-store/);
  const homepage=await req("/");
  assert.equal(homepage.status,200);assert.match(homepage.headers.get("cache-control"),/no-store/);
  const html=await homepage.text();
  assert.match(html,/江西 AI 圈/);assert.ok(!html.includes("\0"));
  assert.ok(!html.includes(bindings.AUTH_SECRET));
  let checked=0;
  const results=await Promise.all(pages.map(async ([path,marker])=>{
    const r=await req(path);assert.equal(r.status,path==="/404"?404:200,path);
    const text=(await r.text()).replace(/<[^>]*>/g,"").replace(/\s+/g,"");
    assert.ok(text.includes(marker.replace(/\s+/g,"")),path);
    const old=path==="/"?"/index.html":path+".html";
    const redirect=await req(old+"?from=bookmark",{redirect:"manual"});
    if(path==="/404")assert.equal(redirect.status,404);
    else {assert.equal(redirect.status,301);assert.equal(redirect.headers.get("location"),path+"?from=bookmark");}
    checked++;
  }));
  assert.equal(checked,17);
  assert.equal((await req("https://foreign.invalid/api/health")).status,421);
  const candidate=mediaMap.assets[0];
  const picture=await req("/api/public/media/"+candidate.fileId);
  assert.equal(picture.status,200);
  assert.equal(digest(Buffer.from(await picture.arrayBuffer())),candidate.sha256);
  assert.match(picture.headers.get("cache-control"),/immutable/);
  assert.equal((await req("/api/public/media/"+candidate.fileId,{headers:{"If-None-Match":'"'+candidate.fileId+'"'}})).status,304);

  // D1V gate remains absent on live domain; email login through real auth
  // application inside workerd, single-use claims and isolated sessions.
  const post=(path,data,more={})=>req(path,{method:"POST",headers:{Origin:origin,
    "Content-Type":"application/json",...more},body:JSON.stringify(data),redirect:"manual"});
  const r=await post("/api/auth/email/request",{email:adminEmail});
  assert.equal(r.status,202);const code=mock.mail.get(adminEmail);assert.ok(code);
  const login=await post("/api/auth/email/verify",{email:adminEmail,code});
  assert.equal(login.status,200);
  const cookieHeader=login.headers.getSetCookie().find(c=>c.startsWith("__Host-jx_session="));
  assert.match(cookieHeader,/HttpOnly/);assert.match(cookieHeader,/Secure/);
  const cookie=cookieHeader.split(";")[0];
  assert.notEqual((await post("/api/auth/email/verify",{email:adminEmail,code})).status,200);
  const me=await(req("/api/me",{headers:{cookie}})).then(r=>r.json());
  assert.ok(me.user.admin);
  // Rollout ordering: an old production-shaped database may lack the new table.
  // Anonymous workspace APIs fail closed; authenticated workspace reads degrade
  // without performing DDL or disabling login, the public pages, or admin.
  const unauthedWorkspace=await req("/workspace",{redirect:"manual"});
  assert.ok([302,303,307].includes(unauthedWorkspace.status));
  assert.match(unauthedWorkspace.headers.get("location"),/^\/login(?:\?|$)/);
  for (const path of ["/api/member/submissions","/api/admin/submissions"]) {
    assert.equal((await req(path)).status,401,path);
    const unavailable=await req(path,{headers:{cookie}});
    assert.equal(unavailable.status,503,path);
    assert.match(unavailable.headers.get("cache-control"),/no-store/);
  }
  assert.equal((await req("/admin",{headers:{cookie}})).status,200);
  assert.equal((await req("/api/admin/content")).status,401);
  assert.equal((await post("/api/auth/logout",{}, {Origin:"https://foreign.invalid",cookie})).status,403);
  const snap=await (await req("/api/admin/content",{headers:{cookie}})).json();
  const preview=await post("/api/admin/content/import/preview",{seed:true,mode:"d1v"},
    {cookie,"X-Profile-Owner":me.user.id,"If-Match":'"'+snap.revision+'"'});
  assert.equal(preview.status,200,await preview.clone().text());
  assert.equal((await preview.json()).counts.assets,49);
  const after=await (await req("/api/admin/content",{headers:{cookie}})).json();
  assert.equal(after.revision,snap.revision,"Explicit seed preview is read-only");
  const oversized=await post("/api/auth/email/request",{email:adminEmail,junk:"x".repeat(70000)});
  assert.equal(oversized.status,413);
  console.log("PASS workerd: exact production module fail-closed + static; 17 SSR routes and legacy aliases; actual Worker API auth, cookies, protected admin, media proxy/304, chunked seed preview, body bounds");

  // Real browser hydration, not just HTML/SSR assertions, on both the
  // current seed and the frozen legacy data shape that a new Worker may find
  // in an existing database. No production records are used in this test.
  if (process.env.CLOUDFLARE_BROWSER === "1") {
    const old = JSON.parse(execFileSync("git", ["show",
      "ba59c4537b68add28c5e4b3f2558199cc1125578:apps/api/content/public-pages.json"],
      {cwd:root}));
    const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||undefined});
    try {
      const { verifyFeedback } = await import("./nav-performance.mjs");
      await verifyFeedback({worker, origin, browser});
      let tested=0;
      for (const [name, data] of [["legacy",old],["community",manifest]]) {
        await importContent({db,manifest:data,assets,mediaMap,replace:true});
        for (const colorScheme of ["light","dark"]) {
          const ctx=await browser.newContext({colorScheme, viewport:{width:390,height:844}});
          try {
            await ctx.route("**/*",async route=>{
              const request=route.request(), u=new URL(request.url());
              if(u.origin!==origin)return route.abort("blockedbyclient");
              const r=await worker.dispatchFetch(request.url(),{
                method:request.method(),headers:request.headers(),
                ...(request.postDataBuffer()?{body:request.postDataBuffer()}:{}),
                redirect:"manual",
              });
              await route.fulfill({status:r.status,headers:Object.fromEntries(r.headers),body:Buffer.from(await r.arrayBuffer())});
            });
            for(const path of ["/","/about","/events","/opc","/login"]){
              const page=await ctx.newPage(),errors=[];
              page.on("pageerror",e=>errors.push(e.message));
              page.on("console",m=>{
                if(["error","warning"].includes(m.type())&&
                  /hydration|hydrate|error #(?:418|423|425)|validateDOMNesting/i.test(m.text()))
                  errors.push(m.text());
              });
              await page.goto(origin+path,{waitUntil:"networkidle"});
              // This control starts disabled on SSR, then useEffect enables
              // it on a genuinely hydrated client. A static HTML page cannot pass.
              await page.waitForFunction(()=>document.querySelector(".jx-appearance select")?.disabled===false);
              const appearance=page.locator(".jx-appearance select");
              await appearance.selectOption(colorScheme);
              assert.equal(await page.locator("html").getAttribute("data-appearance"),colorScheme);
              if(path==="/"){
                const nav=page.locator(".nav-toggle");
                await nav.click();
                assert.equal(await nav.getAttribute("aria-expanded"),"true");
                await page.keyboard.press("Escape");
                assert.equal(await nav.getAttribute("aria-expanded"),"false");
              }
              if(path==="/login"){
                assert.equal(await page.locator('a[href^="/api/auth/d1v/start"]').count(),0);
                assert.ok(await page.locator("#jx-email").isVisible());
              }
              assert.deepEqual(errors,[],name+" "+colorScheme+" "+path+" client render");
              await page.close();tested++;
            }
          } finally { await ctx.close(); }
        }
      }
      assert.equal(tested,20);
      console.log("PASS browser: 20 clean, interactive Worker hydration checks (legacy/current, light/dark); unavailable D1V link absent before and after hydration.");
    } finally {await browser.close();}
  }

  // Cold isolate, provider registration explicitly verified only in the test.
  await worker.dispose();worker=new Miniflare(options({D1V_OAUTH_CALLBACK_VERIFIED:"1"}));
  const auth=await req("/api/auth/options");assert.deepEqual(await auth.json(),{d1v:true,email:true});
  const enabledLogin=await req("/login");
  assert.equal(enabledLogin.status,200);
  assert.match(await enabledLogin.text(),/href="\/api\/auth\/d1v\/start\?returnTo=/);
  const start=await req("/api/auth/d1v/start?returnTo=%2Fevents",{redirect:"manual"});
  assert.equal(start.status,303);
  const flow=start.headers.getSetCookie().find(c=>c.startsWith("__Host-jx_flow=")).split(";")[0];
  const callback=mock.authorize(start.headers.get("location"),origin,"worker-oidc");
  const exchange=await req(callback,{headers:{cookie:flow},redirect:"manual"});
  assert.equal(exchange.status,303);
  const session=exchange.headers.getSetCookie().find(c=>c.startsWith("__Host-jx_session=")).split(";")[0];
  const oidcUser=await (await req("/api/me",{headers:{cookie:session}})).json();
  assert.notEqual(oidcUser.user.id,me.user.id);
  assert.equal(oidcUser.profile.completed,false);
  assert.ok(!oidcUser.user.admin);
  assert.equal((await req("/api/admin/session",{headers:{cookie:session}})).status,403);
  // Both add-on schemas are provisioned out of band by the fixture operator.
  // Real Worker request handlers must not create or alter either table.
  const previousProfile=await req("/api/member/profile",{headers:{cookie:session}});
  assert.equal(previousProfile.status,503);
  await db.exec(await readFile(join(root,"apps/api/src/submissions/schema.sql"),"utf8"));
  await db.exec(await readFile(join(root,"apps/api/src/profile/preferences-v1.sql"),"utf8"));
  const memberHeaders={cookie:session,"X-Profile-Owner":oidcUser.user.id};
  const synthetic={
    nickname:"Worker Test Profile",contactType:"wechat",contactValue:"fixture_private_wechat",
    hometown:"南昌",roles:["developer"],introduction:"This is the synthetic public profile Worker fixture.",
  };
  assert.equal((await post("/api/me/onboarding",synthetic,memberHeaders)).status,200);
  const member=await (await req("/api/admin/members/"+oidcUser.user.id,{headers:{cookie}})).json();
  const patch=(path,body,headers)=>req(path,{
    method:"PATCH",headers:{Origin:origin,"Content-Type":"application/json",...headers},
    body:JSON.stringify(body),
  });
  assert.equal((await patch("/api/admin/members/"+oidcUser.user.id,{status:"approved",confirm:true},{
    cookie,"X-Profile-Owner":me.user.id,"If-Match":'"'+member.member.reviewRevision+'"',
  })).status,200);
  const privateResult=await req("/api/member/profile",{headers:memberHeaders});
  assert.equal(privateResult.status,200);
  assert.match(privateResult.headers.get("cache-control"),/no-store/);
  const initial=await privateResult.json();
  assert.equal(initial.preferences.published,false);
  assert.equal(initial.preferences.publicId,null);
  assert.equal(initial.preferences.visibility.wechat,false);
  assert.equal(initial.profile.contactValue,synthetic.contactValue);
  assert.match(initial.preferences.avatarPreset,/^cloud-cat-(?:0[1-9]|1[0-2])$/);
  const prefsPath="/api/member/profile/preferences";
  const published=await patch(prefsPath,{published:true,avatarPreset:"cloud-cat-07",visibility:{hometown:true}},
    {...memberHeaders,"If-Match":'"'+initial.preferences.revision+'"'});
  assert.equal(published.status,200,await published.clone().text());
  const pref=(await published.json()).preferences;
  const profilePath="/profile/"+pref.publicId, apiPath="/api/public/profiles/"+pref.publicId;
  for(const path of [profilePath,apiPath]) {
    const r=await req(path);
    assert.equal(r.status,200,path);
    assert.match(r.headers.get("cache-control"),/no-store/,path);
    const body=await r.text();
    assert.ok(body.includes(synthetic.nickname),path);
    for(const v of [synthetic.contactValue,oidcUser.user.id,synthetic.introduction,"worker-oidc@example.test"])
      assert.ok(!body.includes(v),"Unexpected private detail on "+path);
  }
  const revoked=await patch(prefsPath,{published:false},{...memberHeaders,"If-Match":'"'+pref.revision+'"'});
  assert.equal(revoked.status,200);
  for(const path of [profilePath,apiPath]) {
    const r=await req(path);
    assert.equal(r.status,404,path);
    assert.match(r.headers.get("cache-control"),/no-store/,path);
    assert.ok(!(await r.text()).includes(synthetic.nickname));
  }
  console.log("PASS Worker profile: additive schema, authenticated settings, approved opt-in, anonymous minimal DTO+SSR, immediate revocation and no private fields.");

  assert.equal(opened,closed,"Every dynamic request closes its own database session");
  assert.equal(sessionIds.size,0);assert.equal(txs.size,0);assert.ok(parallelPeak>1);
  console.log("PASS cold Worker + verified OIDC PKCE/JWKS, independent account, " + opened + " request DB sessions opened/closed; peak parallel " + parallelPeak + "; zero automatic DDL");
} finally {
  await worker?.dispose();await real?.dispose();await db?.close();
  await rm(temp,{recursive:true,force:true});
}
