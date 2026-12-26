import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {applyCommunityUpgrade as upgrade, fingerprint as hash} from "../apps/api/src/content/community-upgrade.mjs";
import {validateManifest} from "../apps/api/src/content/validate.mjs";

const seed = JSON.parse(readFileSync(new URL("../apps/api/content/public-pages.json", import.meta.url)));
const key = id => ({by:"slug", id});
const change = (path, before, after) => ({path, before:hash(before), after:hash(after), value:after});
const patch = [change(["pages", key("home"), "title"],"original","new title"),
  {path:["pages",key("old")],before:hash({slug:"old",title:"archived"}),after:null},
  {path:["pages",key("new")],before:null,after:hash({slug:"new"}), value:{slug:"new"}}];
const original = {pages:[{slug:"extra",title:"editor's own page"}, {slug:"home",title:"original",additional:"recent draft"}, {slug:"old",title:"archived"}]};
test("three-way upgrade is keyed and repeatable and leaves unrelated/newer edits and order intact", () => {
  const r=upgrade(original,patch);
  assert.deepEqual(r.conflicts,[]);assert.equal(r.changed,3);
  assert.deepEqual(r.manifest.pages.map(p=>p.slug),["extra","home","new"]);
  assert.equal(r.manifest.pages[1].additional,"recent draft");
  assert.equal(original.pages[1].title,"original");
  assert.equal(upgrade(r.manifest,patch).changed,0);
});
test("editing a targeted field, deleting its parent or introducing a new personal reference refuses the complete patch", () => {
  for (const mutate of [
    x=>x.pages[1].title="concurrent text", x=>x.pages.splice(1,1),
    x=>x.pages[0].alt="莫西分享", x=>x.pages[0].src="/img/gallery-13-opc-meet.webp"
  ]) {
    const x=structuredClone(original);mutate(x);const before=structuredClone(x);
    const r=upgrade(x,patch);assert.ok(r.conflicts.length);assert.equal(r.manifest,null);assert.deepEqual(x,before);
  }
});
test("verified reordering preserves new rows, and never clobbers an editor's conflicting order",()=>{
  const op={path:["pages"],orderBy:"slug",keys:["c","a","b"],before:hash(["a","b","c"]),after:hash(["c","a","b"])};
  const pages=ids=>({pages:ids.map(slug=>({slug}))});
  assert.deepEqual(upgrade(pages(["a","x","b","c"]),[op]).manifest,pages(["c","x","a","b"]));
  assert.equal(upgrade(pages(["c","x","a","b"]),[op]).changed,0);
  assert.equal(upgrade(pages(["b","c","x","a"]),[op]).manifest,null);
});
test("fresh installs validate; public record names, photo watermarks, portrait and QR only appear in the profile",()=>{
  validateManifest(seed);
  const r=upgrade(seed);assert.equal(r.changed,0);assert.deepEqual(r.conflicts,[]);
  const profile=seed.pages.find(p=>p.slug==="people/moxi"), pub=seed.pages.filter(p=>p!==profile);
  assert.match(JSON.stringify(profile),/莫西/);assert.doesNotMatch(JSON.stringify(pub),/莫西|moxi-avatar|wechat-qr/);
  assert.equal(profile.sections.find(s=>s.key==="gallery").entries[0].node.children[0].children[2].children.length,7);
  const home=pub.find(p=>p.slug==="home");
  assert.equal(home.sections.flatMap(s=>s.entries).filter(e=>e.kind==="gallery-photo").length,25);
  const elig=pub.find(p=>p.slug==="events").sections.flatMap(s=>s.entries).filter(e=>e.kind==="news-record");
  assert.equal(elig.length,38);
});
