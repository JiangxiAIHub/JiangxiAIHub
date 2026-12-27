"""Independent editorial migration audit against the frozen legacy Git objects.

Run from the repository root with Python 3 (standard library only) and full
history and Node 22+: python3 tests/e2e/source-coverage.py
This script doesn't generate or modify site content, fetch URLs, or use credentials.
"""
from collections import Counter
from hashlib import sha256
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urljoin, urlsplit
import json, re, subprocess
import sys

BASE = "61a717549b43fda16312852d31b556a1cb23d2c0"
ORIGIN = "https://jiangxiai.top"
VOID = set("area base br col embed hr img input link meta param source track wbr".split())
TAGS = set("h1 h2 h3 h4 p summary dt dd li figcaption time".split())


class Element:
    def __init__(self, tag, attrs=()):
        self.tag, self.attrs, self.children = tag, dict(attrs), []

    def walk(self):
        yield self
        for child in self.children:
            if isinstance(child, Element):
                yield from child.walk()

    def text(self):
        return "".join(x.text() if isinstance(x, Element) else x for x in self.children)

    def has_class(self, name):
        return name in self.attrs.get("class", "").split()


class Parser(HTMLParser):
    def __init__(self, source):
        super().__init__(convert_charrefs=True)
        self.root = Element("root")
        self.stack = [self.root]
        self.feed(source)

    def handle_starttag(self, tag, attrs):
        node = Element(tag, attrs)
        self.stack[-1].children.append(node)
        if tag not in VOID:
            self.stack.append(node)

    def handle_startendtag(self, tag, attrs):
        self.stack[-1].children.append(Element(tag, attrs))

    def handle_endtag(self, tag):
        for i in range(len(self.stack) - 1, 0, -1):
            if self.stack[i].tag == tag:
                del self.stack[i:]
                break

    def handle_data(self, data):
        self.stack[-1].children.append(data)


def old(path):
    return subprocess.check_output(["git", "show", BASE + ":" + path])


def main(path):
    root = Parser(old(path).decode("utf-8")).root
    return next(node for node in root.walk() if node.tag == "main")


def compact(text):
    return re.sub(r"\s+", "", text)


def semantic_content(entry):
    if entry["kind"] == "gallery-photo":
        return entry["tag"] + entry["caption"]
    if entry["kind"] == "news-record":
        return " ".join(str(entry.get(k, "")) for k in ("date","source","title","summary","label"))
    def node_text(node):
        if isinstance(node, str):
            return node
        if isinstance(node, dict):
            return "".join(node_text(v) for v in node.get("children", []))
        return ""
    return node_text(entry["node"])


def expanded_section(section):
    by_key = {e["key"]:e for e in section["entries"]}
    assert len(by_key)==len(section["entries"])
    visited = set()

    def expand(key, parents=()):
        assert key in by_key and key not in parents, ("Bad structural reference", key)
        visited.add(key)
        return render(by_key[key]["node"], parents+(key,))

    def render(node, parents=()):
        if isinstance(node, str):
            return node
        if isinstance(node, dict):
            if "ref" in node:
                return expand(node["ref"], parents)
            if "widget" in node:
                kind = {"gallery":"gallery-photo","news":"news-record"}[node["widget"]]
                matches = [e for e in section["entries"] if e["kind"]==kind]
                visited.update(e["key"] for e in matches)
                return " ".join(semantic_content(e) for e in matches)
            return "".join(render(c,parents) for c in node.get("children",[]))
        return ""
    text = expand("root")
    assert visited==set(by_key), ("Data exists but does not render", section["key"], set(by_key)-visited)
    return text


def canonical(href, source):
    if href.startswith("#"):
        return href
    url = urlsplit(urljoin(ORIGIN + "/" + source, href))
    if url.netloc != "jiangxiai.top":
        return href
    path = url.path
    if path == "/index.html":
        path = "/"
    elif path.endswith(".html"):
        path = path[:-5]
    return path + ("?" + url.query if url.query else "") + ("#" + url.fragment if url.fragment else "")


def url_values(value, keys):
    if isinstance(value, dict):
        for key, item in value.items():
            if key in keys and isinstance(item, str):
                yield item
            yield from url_values(item, keys)
    elif isinstance(value, list):
        for child in value:
            yield from url_values(child, keys)


def single(nodes, cls):
    return next(x for x in nodes if x.has_class(cls))


def check():
    # Stage 1: prove the normalized legacy snapshot really preserved the HTML.
    # Stage 2 (below): replay only the reviewed community patch against that
    # snapshot, then independently verify rendering and attribution transfers.
    prior = "ba59c4537b68add28c5e4b3f2558199cc1125578"
    manifest = json.loads(subprocess.check_output(["git","show",prior+":apps/api/content/public-pages.json"]))
    pages = {p["slug"]:p for p in manifest["pages"]}
    all_paths = subprocess.check_output(["git","ls-tree","-r","--name-only",BASE],text=True).splitlines()
    source_paths = [p for p in all_paths if p.endswith(".html") and ("/" not in p or p.startswith("events/")) and p != "404.html"]
    expected = {("home" if p == "index.html" else p[:-5]) for p in source_paths} | {"chrome"}
    assert len(manifest["pages"]) == len(pages) and set(pages) == expected
    failures, total, href_count, media_count = [], 0, 0, 0
    for path in source_paths:
        slug = "home" if path == "index.html" else path[:-5]
        text = compact(" ".join(expanded_section(s) for s in pages[slug]["sections"]))
        source = main(path)
        outbound = {canonical(x.attrs["href"],path) for x in source.walk()
                    if x.tag=="a" and "href" in x.attrs}
        stored = set(url_values(pages[slug],{"href","url","sourceUrl"}))
        assert outbound <= stored, (slug,"Lost link",outbound-stored)
        href_count += len(outbound)
        images = {canonical(x.attrs[attr],path) for x in source.walk()
                  for attr in ["src","srcset"] if attr in x.attrs and x.tag in {"img","source"}}
        recorded = set(url_values(pages[slug],{"src","srcSet"}))
        assert images <= recorded, (slug,"Lost image reference",images-recorded)
        media_count += len(images)
        n = 0
        for target in source.walk():
            if target.tag not in TAGS:
                continue
            word = compact(target.text())
            if len(word) < 3:
                continue
            n += 1
            if word not in text:
                failures.append((slug, target.tag, word[:180]))
        total += n
        print(f"{slug:33s} {n:3d} source text units")
    home = [e for s in pages["home"]["sections"] for e in s["entries"] if e["kind"] == "gallery-photo"]
    originals = [x for x in main("index.html").walk() if x.has_class("g-item")]
    assert len(originals) == len(home) == 32
    for original, entry in zip(originals, home):
        nodes = list(original.walk())
        image = next(n for n in nodes if n.tag=="img")
        caption = next(n for n in nodes if n.tag=="figcaption")
        assert entry["src"] == canonical(image.attrs["src"],"index.html")
        assert entry["alt"] == image.attrs["alt"]
        assert entry["category"] == original.attrs["data-cat"]
        assert compact(entry["tag"] + entry["caption"]) == compact(caption.text())
    events = [e for s in pages["events"]["sections"] for e in s["entries"] if e["kind"] == "news-record"]
    original_events = [x for x in main("events.html").walk() if x.has_class("news-item")]
    assert len(events) == len(original_events) == 38
    assert Counter(e["type"] for e in events)=={"wechat":20,"media":18}
    raw = old("events-data.js").decode()
    source_records = json.JSONDecoder().raw_decode(raw[raw.index("["):])[0]
    originals_by_id = {n["id"]:n for n in source_records}
    assert len(source_records)==37 and len(originals_by_id)==37
    for e,n in zip(events,original_events):
        assert n.attrs["data-news-id"] == e["id"]
        assert n.attrs["data-type"] == e["type"]
        assert n.attrs["data-category"] == e["category"]
        assert n.has_class("featured") == e["featured"]
        js = originals_by_id.get(e["id"])
        if js:
            assert {"id":e["id"],**e.get("sourceRecord",{})}==js, f"Lost JS source record {e['id']}"
            assert e.get("sourceUrl")==js["url"]
            assert e.get("city")==js.get("city")
            assert e.get("categoryLabel")==js.get("categoryLabel")
        nodes = list(n.walk())
        card = next((x for x in nodes if x.has_class("news-card")),None)
        if card:
            assert e["url"] == canonical(card.attrs["href"],"events.html")
            for key in ("title","source","date","summary"):
                found = [x for x in nodes if x.has_class("news-"+key)]
                assert compact(e.get(key,"")) == compact(found[0].text() if found else "")
        elif js:
            for key in ("title","source","summary"):
                assert compact(e.get(key,"")) == compact(js.get(key,""))
            assert e["date"].replace(".","-")==js["date"]
            assert e["url"]==js["url"]
        else:
            assert e["sourceStatus"]=="missing",f"Missing source must be explicit: {e['id']}"
            assert not e["url"],f"Missing original should not have invented link: {e['id']}"
    assets = [p for p in all_paths if p.startswith("img/") or p.startswith("favicon.")]
    assert len(assets)==49
    for name in assets:
        data=old(name)
        assert sha256(Path(name).read_bytes()).digest()==sha256(data).digest(),f"Original asset changed: {name}"
    print(f"Source coverage: {total} text units; {href_count} page link refs / {media_count} image refs; {len(home)} exact photos; {len(events)} event slots (37 data records, 1 missing-source provenance); {len(assets)} unchanged asset byte hashes.")
    if failures:
        for f in failures: print("MISSING:", *f, file=sys.stderr)
        raise AssertionError(f"{len(failures)} lost text units")

    upgraded = json.loads(Path("apps/api/content/public-pages.json").read_text())
    actual = subprocess.check_output(["node","--input-type=module","-e",
        "import {applyCommunityUpgrade as up} from './apps/api/src/content/community-upgrade.mjs';" +
        "import {appendD1VToRosters as partners} from './apps/api/src/content/partner-rosters.mjs';" +
        "import fs from 'node:fs';const r=up(JSON.parse(fs.readFileSync(0)));if(r.conflicts.length)throw Error(JSON.stringify(r.conflicts));" +
        "const p=partners(r.manifest);if(p.targets?.filter(x=>x.change==='append').length!==2)throw Error('Unexpected roster targets');process.stdout.write(JSON.stringify(p.manifest));"],
        input=json.dumps(manifest).encode())
    assert json.loads(actual) == upgraded, "unreviewed content changes outside the reviewed community and partner migrations"
    updated = {p["slug"]:p for p in upgraded["pages"]}
    assert set(updated)==set(pages)|{"people/moxi"}
    for p in updated.values():
        for section in p["sections"]: expanded_section(section)
    profile = updated["people/moxi"]
    public = [p for p in updated.values() if p is not profile]
    assert "莫西" not in json.dumps(public, ensure_ascii=False)
    figures = {}
    def collect(node):
        if isinstance(node, dict):
            if node.get("tag")=="figure":
                img, caption=node["children"]
                figures[img["attrs"]["src"]] = (img["attrs"]["alt"], "".join(caption["children"]))
            for v in node.values(): collect(v)
        elif isinstance(node,list):
            for v in node: collect(v)
    collect(next(s for s in profile["sections"] if s["key"]=="gallery"))
    public_photos = {e["src"]:e for s in updated["home"]["sections"] for e in s["entries"] if e["kind"]=="gallery-photo"}
    assert len(figures)==7 and len(public_photos)==25 and not figures.keys() & public_photos.keys()
    assert {e["src"] for e in home} == figures.keys() | public_photos.keys()
    for e in home:
        if e["src"] in figures: assert figures[e["src"]] == (e["alt"],e["caption"])
        else: assert e==public_photos[e["src"]]
    profile_media = set(url_values(profile, {"src", "srcSet"}))
    private_media = set(figures) | {"/img/moxi-avatar.webp","/img/wechat-qr.webp"}
    assert private_media <= profile_media and not private_media & set(url_values(public,{"src","srcSet"}))
    source_links = set(url_values(profile,{"href","url","sourceUrl"}))
    for e in events:
        if "莫西" in json.dumps(e, ensure_ascii=False):
            assert (e.get("sourceUrl") or e.get("url")) in source_links, ("lost byline reference", e["id"])
    assert len([e for s in updated["events"]["sections"] for e in s["entries"] if e["kind"]=="news-record"])==len(events)
    print("Community upgrade: all unrelated normalized data retained; 25 public photos + 7 credited originals; 38 event slots; dedicated attribution, portrait and contact verified.")

if __name__ == "__main__":
    check()
