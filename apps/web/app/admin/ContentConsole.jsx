import { useEffect, useRef, useState } from "react";
import PanelLoading from "../components/PanelLoading";
import { useBlocker } from "@remix-run/react";
import {
  changeCounts,
  clone,
  editableLeaves,
  makeKey,
  moveEntry,
  newPage,
  newSection,
  node,
  addEntry,
  removeEntry,
  cascadeKeys,
  validKey,
  validSlug,
  writeLeaf,
} from "./content-model.mjs";
import { safeHref } from "../public-pages/safe-attributes";
import { SectionContent } from "../public-pages/RenderContent";
import "./content-console.css";
const groupLabels = {
  pages: "页面",
  sections: "栏目",
  entries: "条目",
  assets: "素材",
  remoteAssets: "已映射素材",
  localAssets: "本站直出素材",
};
const typeLabels = {
  "rich-block": "正文与布局",
  "gallery-photo": "活动照片",
  "news-record": "活动记录",
  "city-circle": "城市圈",
  "city-overview": "城市概览",
  "public-member": "同行名录",
  "team-member": "团队成员",
  milestone: "里程碑",
  "changelog-item": "更新日志",
  faq: "常见问题",
  "opc-space": "OPC 空间",
  "opc-case": "OPC 案例",
  "demand-template": "需求模板",
  solution: "落地方案",
  "community-brand": "社区品牌",
  partner: "合作伙伴",
  "news-source": "信息源",
  "interest-card": "交流方向",
  "join-path": "加入方式",
  "practice-track": "实践路径",
};
const typeLabel = (kind) => typeLabels[kind] || kind || "未分类";
const errText = (error) => {
  if (error?.data?.error === "partner_roster_conflict")
    return [error.data.message, ...(error.data.paths || [])].join(" ");
  if (error?.data?.error === "community_migration_conflict")
    return `有 ${error.data.count} 处个人档案迁移冲突，未写入。请核对：${(error.data.paths || []).join("；")}`;

  if (error?.data?.error === "account_changed")
    return "账号已切换，请重新打开后台。";
  if (error?.status === 409)
    return error.data?.error === "delete_confirmation_required"
      ? "删除涉及其他资料，请确认完整变更范围后重试。"
      : "内容版本已更新。你的草稿仍保留；请重新读取并核对，避免覆盖他人的变更。";
  if (error?.status === 401 || error?.status === 403)
    return "登录状态或管理权限已变化，请重新登录。草稿未提交。";
  return error?.data?.message && typeof error.data.message === "string"
    ? error.data.message.slice(0, 250)
    : error?.message || "暂时无法完成，请稍后重试。";
};
const by = (x, s) =>
  JSON.stringify(x).toLocaleLowerCase().includes(s.toLocaleLowerCase());
const plural = (count) =>
  Object.entries(count || {})
    .filter(([, n]) => Number.isFinite(n))
    .map(([k, n]) => `${groupLabels[k] || k} ${n}`)
    .join(" · ");
const getPath = (p) => (p.slug === "home" ? "/" : "/" + p.slug);
const formatBytes = (n) =>
  n >= 1024 * 1024
    ? (n / (1024 * 1024)).toFixed(1) + " MB"
    : (n / 1024).toFixed(1) + " KB";
function Field({
  label,
  value,
  onChange,
  multi = false,
  type = "text",
  required = false,
  placeholder = "",
  disabled = false,
}) {
  return (
    <label className="cc-field">
      <span>
        {label}
        {required ? " *" : ""}
      </span>
      {multi ? (
        <textarea
          value={value ?? ""}
          onChange={(e) => onChange(e.target.value)}
          rows={3}
          placeholder={placeholder}
          disabled={disabled}
        />
      ) : (
        <input
          value={value ?? ""}
          onChange={(e) => onChange(e.target.value)}
          type={type}
          placeholder={placeholder}
          required={required}
          disabled={disabled}
        />
      )}
    </label>
  );
}
function Button({ children, className = "", ...rest }) {
  return (
    <button type="button" className={"cc-button " + className} {...rest}>
      {children}
    </button>
  );
}
function Confirm({ value, onClose }) {
  const ref = useRef(null);
  useEffect(() => {
    if (value) {
      ref.current?.showModal();
      return () => ref.current?.close();
    }
  }, [value]);
  if (!value) return null;
  return (
    <dialog
      ref={ref}
      className="cc-dialog"
      onCancel={(e) => {
        e.preventDefault();
        onClose(false);
      }}
      aria-labelledby="cc-confirm-title"
    >
      <h3 id="cc-confirm-title">{value.title}</h3>
      <p>{value.detail}</p>
      <div className="cc-actions">
        <Button onClick={() => onClose(false)}>取消</Button>
        <Button
          className={value.danger ? "cc-danger" : "cc-primary"}
          onClick={() => {
            const action = value.run;
            onClose(true);
            action();
          }}
        >
          {value.label || "确认"}
        </Button>
      </div>
    </dialog>
  );
}
function FormDialog({ children, onClose }) {
  const ref = useRef(null);
  useEffect(() => {
    const el = ref.current;
    el?.showModal();
    return () => el?.close();
  }, []);
  return (
    <dialog
      className="cc-dialog"
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      aria-label="新增或编辑资料"
    >
      {children}
    </dialog>
  );
}
function DraftPreview({ page, assets }) {
  const [opened, setOpened] = useState(false);
  const byPath = new Map(assets.map((a) => [a.path, a.url || a.path]));
  // Do not fetch unregistered draft image URLs in the preview.
  function walk(v, k) {
    if (typeof v === "string" && ["src", "srcSet"].includes(k))
      return byPath.get(v) || "";
    if (Array.isArray(v)) return v.map((x) => walk(x, k));
    if (v && typeof v === "object")
      return Object.fromEntries(
        Object.entries(v).map(([key, value]) => [key, walk(value, key)])
      );
    return v;
  }
  return (
    <details
      className="cc-details"
      onToggle={(e) => setOpened(e.currentTarget.open)}
    >
      <summary>预览草稿</summary>
      <p className="cc-note">
        在浏览器中渲染当前草稿（未发布），链接不会导航，未知素材不会请求外部服务。
      </p>
      {opened && (
        <div className="cc-preview" inert="">
          {page.slug === "chrome" && page.nav && (
            <div className="cc-preview-nav">
              <img
                src={byPath.get(page.nav.brand.src) || undefined}
                alt={page.nav.brand.alt || "品牌"}
              />
              {[...page.nav.primary, ...page.nav.secondary].map((row, i) => (
                <span key={i}>{row.label}</span>
              ))}
            </div>
          )}
          {walk(page.sections, "").map((s) => (
            <SectionContent key={s.key} section={s} />
          ))}
        </div>
      )}
      {opened && (
        <details>
          <summary>查看当前数据 JSON</summary>
          <pre className="cc-json">{JSON.stringify(page, null, 2)}</pre>
        </details>
      )}
    </details>
  );
}
function AssetPicker({ label, value, assets, change }) {
  const [q, setQ] = useState("");
  const matches = assets.filter((a) => by(a.path, q)).slice(0, 100);
  return (
    <div className="cc-assetpicker">
      <Field label={label} value={value} onChange={change} />
      <label className="cc-field">
        <span>从已校验素材引用</span>
        <input
          value={q}
          placeholder="搜索素材路径"
          onChange={(e) => setQ(e.target.value)}
        />
        <select
          aria-label={label + "（选择素材）"}
          value={matches.some((a) => a.path === value) ? value : ""}
          onChange={(e) => e.target.value && change(e.target.value)}
        >
          <option value="">请选择素材</option>
          {matches.map((a) => (
            <option key={a.path} value={a.path}>
              {a.path}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}
function RichEditor({ entry, assets, onChange }) {
  const [expanded, setExpanded] = useState(false),
    [tag, setTag] = useState("p");
  const leaf = editableLeaves(entry.node);
  const update = (path, value) =>
    onChange({ ...entry, node: writeLeaf(entry.node, path, value) });
  function append() {
    if (!entry.node?.children) return;
    const next = clone(entry);
    const attrs =
      tag === "a"
        ? { href: "#" }
        : tag === "img"
        ? { src: assets[0]?.path || "", alt: "" }
        : {};
    next.node.children.push(node(tag, tag === "img" ? [] : [""], attrs));
    onChange(next);
    setExpanded(true);
  }
  return (
    <details
      className="cc-details"
      open={expanded}
      onToggle={(e) => setExpanded(e.currentTarget.open)}
    >
      <summary>
        正文、链接与素材{" "}
        <span className="cc-muted">{leaf.length} 个可编辑字段</span>
      </summary>
      <p className="cc-note">
        逐项修改原有结构中的文字、链接和图片。不会执行 HTML
        或脚本。完整布局与复杂结构可通过数据导入维护。
      </p>
      <div className="cc-rich-fields">
        {leaf.map((l, i) =>
          l.type === "src" || l.type === "srcSet" ? (
            <AssetPicker
              key={l.path.join(".")}
              label={l.label + " " + (i + 1)}
              value={l.value}
              assets={assets}
              change={(v) => update(l.path, v)}
            />
          ) : (
            <Field
              key={l.path.join(".")}
              label={l.label + " " + (i + 1)}
              value={l.value}
              multi={l.type === "text"}
              onChange={(v) => update(l.path, v)}
            />
          )
        )}
      </div>
      <div className="cc-inline">
        <label className="cc-field">
          <span>新增内容块</span>
          <select value={tag} onChange={(e) => setTag(e.target.value)}>
            <option value="p">正文段落</option>
            <option value="h2">二级标题</option>
            <option value="h3">三级标题</option>
            <option value="a">链接</option>
            <option value="img">图片</option>
          </select>
        </label>
        <Button onClick={append}>添加内容块</Button>
      </div>
    </details>
  );
}
function EntryEditor({ entry, assets, onChange }) {
  const set = (k, v) => onChange({ ...entry, [k]: v });
  const { kind } = entry;
  const labels = {
    title: "条目标题",
    caption: "照片说明",
    alt: "图片替代文本",
    tag: "照片标签",
    category: "分类",
    date: kind === "member-event" ? "活动日期（YYYY-MM-DD）" : "发布日期（YYYY-MM-DD）",
    source: "来源",
    summary: "摘要",
    url: "阅读链接",
    sourceUrl: "原始来源链接",
    label: "链接按钮文案",
    city: "城市",
    categoryLabel: "分类名称",
    status: "状态",
    description: "描述",
    href: "链接地址",
  };
  const keys =
    kind === "gallery-photo"
      ? ["category", "alt", "tag", "caption"]
      : kind === "news-record"
      ? [
          "title",
          "date",
          "source",
          "category",
          "summary",
          "url",
          "label",
          "city",
          "categoryLabel",
          "sourceUrl",
        ]
      : Object.keys(labels).filter(
          (k) =>
            entry[k] !== undefined || (k === "title" && kind !== "rich-block")
        );
  return (
    <div className="cc-entry-edit">
      {entry.sourceStatus === "missing" && (
        <p className="cc-warning">
          旧站该记录没有原始来源。补充真实标题与链接后可清除缺失状态；不会自动编造资料。
          <Button onClick={() => set("sourceStatus", "verified")}>
            标记已补齐
          </Button>
        </p>
      )}
      <div className="cc-fields">
        {keys.map((key) => (
          <Field
            key={key}
            label={labels[key]}
            value={entry[key]}
            multi={["summary", "description", "caption"].includes(key)}
            onChange={(v) => set(key, v)}
          />
        ))}
      </div>
      {kind === "news-record" && (
        <div className="cc-inline">
          <label className="cc-field">
            <span>记录类别</span>
            <select
              value={entry.type}
              onChange={(e) => set("type", e.target.value)}
            >
              <option value="wechat">实战笔记</option>
              <option value="media">公开见闻</option>
            </select>
          </label>
          <label className="cc-check">
            <input
              type="checkbox"
              checked={!!entry.featured}
              onChange={(e) => set("featured", e.target.checked)}
            />
            推荐记录
          </label>
        </div>
      )}
      {(kind === "gallery-photo" || entry.src !== undefined) && (
        <AssetPicker
          label="图片资源"
          value={entry.src}
          assets={assets}
          change={(v) => set("src", v)}
        />
      )}
      {entry.node && !["member-event", "member-collaboration"].includes(kind) && (
        <RichEditor
          key={entry.key}
          entry={entry}
          assets={assets}
          onChange={onChange}
        />
      )}
      {entry.sourceRecord && (
        <details className="cc-details">
          <summary>冻结的历史来源记录（只读）</summary>
          <dl>
            {Object.entries(entry.sourceRecord).map(([k, v]) => (
              <div key={k}>
                <dt>{labels[k] || k}</dt>
                <dd>{String(v)}</dd>
              </div>
            ))}
          </dl>
        </details>
      )}
    </div>
  );
}
function MetaEditor({ page, onChange }) {
  const rows = Array.isArray(page.meta) ? page.meta : [];
  function change(i, key, v) {
    const next = clone(rows);
    next[i][key] = v;
    onChange({ ...page, meta: next });
  }
  function remove(i) {
    onChange({ ...page, meta: rows.filter((_, j) => j !== i) });
  }
  return (
    <details className="cc-details">
      <summary>
        SEO 与社交分享配置 <span className="cc-muted">{rows.length} 条</span>
      </summary>
      <p className="cc-note">
        页面标题与描述优先使用上方字段，其他 Open Graph、canonical
        与结构化数据按已存记录呈现。
      </p>
      {rows.map((row, i) => {
        const key =
          row.tagName === "link"
            ? "href"
            : "title" in row
            ? "title"
            : "content";
        return "script:ld+json" in row ? (
          <StructuredMeta
            key={i}
            row={row}
            change={(v) => change(i, "script:ld+json", v)}
          />
        ) : (
          <div className="cc-inline" key={i}>
            <Field
              label={row.name || row.property || row.rel || "标题"}
              value={row[key]}
              onChange={(v) => change(i, key, v)}
            />
            <Button onClick={() => remove(i)}>移除</Button>
          </div>
        );
      })}
      <div className="cc-actions">
        <Button
          onClick={() =>
            onChange({
              ...page,
              meta: [...rows, { name: "keywords", content: "" }],
            })
          }
        >
          添加关键词字段
        </Button>
        <Button
          onClick={() =>
            onChange({
              ...page,
              meta: [...rows, { property: "og:title", content: page.title }],
            })
          }
        >
          添加分享标题
        </Button>
      </div>
    </details>
  );
}
function StructuredMeta({ row, change }) {
  const [text, setText] = useState(
      JSON.stringify(row["script:ld+json"], null, 2)
    ),
    [msg, setMsg] = useState("");
  return (
    <details className="cc-details">
      <summary>结构化数据 JSON-LD</summary>
      <Field label="结构化数据" multi value={text} onChange={setText} />
      <Button
        onClick={() => {
          try {
            const x = JSON.parse(text);
            if (
              !x ||
              typeof x !== "object" ||
              Array.isArray(x) ||
              /[<>]/.test(text)
            )
              throw new Error();
            change(x);
            setMsg("已更新草稿");
          } catch {
            setMsg("请输入不含 HTML 的有效 JSON 对象");
          }
        }}
      >
        应用结构化数据
      </Button>
      <span role="status">{msg}</span>
    </details>
  );
}
function ChromeEditor({ page, assets, change }) {
  const nav = page.nav;
  if (!nav) return <p>导航配置暂缺，请从历史数据导入。</p>;
  const patch = (k, v) => change({ ...page, nav: { ...nav, [k]: v } });
  const patchRow = (k, i, field, v) =>
    patch(
      k,
      nav[k].map((r, j) => (j === i ? { ...r, [field]: v } : r))
    );
  function shift(k, i, d) {
    const a = [...nav[k]],
      j = i + d;
    if (j < 0 || j >= a.length) return;
    [a[i], a[j]] = [a[j], a[i]];
    patch(k, a);
  }
  return (
    <div className="cc-stack">
      <h3>品牌与导航</h3>
      <AssetPicker
        label="品牌标识"
        value={nav.brand?.src}
        assets={assets}
        change={(src) => patch("brand", { ...nav.brand, src })}
      />
      <Field
        label="标识替代文本"
        value={nav.brand?.alt}
        onChange={(alt) => patch("brand", { ...nav.brand, alt })}
      />
      <AssetPicker
        label="Favicon"
        value={nav.favicon}
        assets={assets}
        change={(v) => patch("favicon", v)}
      />
      {["primary", "secondary"].map((k) => (
        <section className="cc-panel" key={k}>
          <h4>{k === "primary" ? "主导航" : "更多菜单"}</h4>
          {(nav[k] || []).map((item, i) => (
            <div className="cc-nav-row" key={i}>
              <Field
                label="显示名称"
                value={item.label}
                onChange={(v) => patchRow(k, i, "label", v)}
              />
              <Field
                label="站内链接"
                value={item.href}
                onChange={(v) => patchRow(k, i, "href", v)}
              />
              <div className="cc-actions">
                <Button
                  disabled={!i}
                  aria-label="上移导航"
                  onClick={() => shift(k, i, -1)}
                >
                  ↑
                </Button>
                <Button
                  disabled={i === nav[k].length - 1}
                  aria-label="下移导航"
                  onClick={() => shift(k, i, 1)}
                >
                  ↓
                </Button>
                <Button
                  onClick={() =>
                    patch(
                      k,
                      nav[k].filter((_, j) => i !== j)
                    )
                  }
                >
                  移除
                </Button>
              </div>
            </div>
          ))}
          <Button
            onClick={() =>
              patch(k, [...(nav[k] || []), { label: "", href: "/" }])
            }
          >
            添加导航链接
          </Button>
        </section>
      ))}
      <div className="cc-fields">
        <Field
          label="联系入口文案"
          value={nav.contact?.label}
          onChange={(label) => patch("contact", { ...nav.contact, label })}
        />
        <Field
          label="联系入口链接"
          value={nav.contact?.href}
          onChange={(href) => patch("contact", { ...nav.contact, href })}
        />
      </div>
    </div>
  );
}
function ContentEditor({
  draft,
  assets,
  tab,
  edit,
  ask,
  dirty,
  busy,
  save,
  reload,
}) {
  const pages = draft.pages,
    [query, setQuery] = useState(""),
    [pageSlug, setPage] = useState("home"),
    [sectionKey, setSection] = useState(""),
    [entryKey, setEntry] = useState(""),
    [entrySearch, setEntrySearch] = useState(""),
    [sort, setSort] = useState("stored"),
    [newKind, setNewKind] = useState("rich-block");
  const [create, setCreate] = useState(null),
    [form, setForm] = useState({}),
    [problem, setProblem] = useState("");
  const config = tab === "config" || tab === "settings";
  const page =
    pages.find((p) => p.slug === (config ? "chrome" : pageSlug)) ||
    (!config ? pages.find((p) => p.slug !== "chrome") : undefined);
  const section =
    page?.sections.find((s) => s.key === sectionKey) || page?.sections[0];
  const entry =
    section?.entries.find((e) => e.key === entryKey) || section?.entries[0];
  const list = pages.filter(
    (p) => p.slug !== "chrome" && by([p.slug, p.title], query)
  );
  const kinds = [
    ...new Set([
      ...(section?.entries.map((e) => e.kind) || []),
      "rich-block",
      "news-record",
      "gallery-photo",
      "city-circle",
      "faq",
      "team-member",
      "public-member",
      "solution",
      "opc-space",
      "news-source",
      "changelog-item",
    ]),
  ];
  const filtered = (section?.entries || []).filter((e) =>
    by(
      [e.key, e.kind, e.title, e.caption, e.alt, e.source, e.date],
      entrySearch
    )
  );
  if (sort === "name")
    filtered.sort((a, b) =>
      (a.title || a.key).localeCompare(b.title || b.key, "zh-CN")
    );
  else if (sort === "date")
    filtered.sort((a, b) =>
      String(b.date || "").localeCompare(String(a.date || ""))
    );
  function modifyPage(fn) {
    if (!page) return;
    edit((m) => fn(m.pages.find((p) => p.slug === page.slug)));
  }
  function modifySection(fn) {
    if (!section) return;
    modifyPage((p) => fn(p.sections.find((s) => s.key === section.key)));
  }
  function changeEntry(v) {
    modifySection((s) => {
      const index = s.entries.findIndex((e) => e.key === v.key);
      if (index >= 0) s.entries[index] = v;
    });
  }
  function start(kind) {
    setCreate(kind);
    setProblem("");
    setForm({
      key:
        kind === "section"
          ? makeKey(
              "section",
              page.sections.map((s) => s.key)
            )
          : kind === "entry"
          ? makeKey(
              newKind,
              section.entries.map((e) => e.key)
            )
          : "",
      title: "",
      description: "",
      kind: newKind,
    });
  }
  function complete(event) {
    event.preventDefault();
    setProblem("");
    try {
      const key = form.key.trim(),
        title = form.title.trim();
      if (create === "page") {
        if (
          !validSlug(key) ||
          pages.some((p) => p.slug === key) ||
          /^(?:admin|api|login|404|chrome|home)(?:\/|$)/.test(key) ||
          !title
        )
          throw new Error("请输入唯一的页面路径和标题；保留路径不可使用。");
        edit((m) => m.pages.push(newPage(key, title, form.description)));
        setPage(key);
        setSection("");
        setEntry("");
      }
      if (create === "section") {
        if (
          !validKey(key) ||
          page.sections.some((s) => s.key === key) ||
          !title
        )
          throw new Error("请输入唯一栏目编号和标题。");
        modifyPage((p) => p.sections.push(newSection(key, title)));
        setSection(key);
        setEntry("");
      }
      if (create === "entry") {
        if (!validKey(key) || section.entries.some((e) => e.key === key))
          throw new Error("请输入唯一的条目编号。");
        modifySection((s) => addEntry(s, form.kind, key));
        setEntry(key);
      }
      setCreate(null);
    } catch (err) {
      setProblem(err.message);
    }
  }
  const basePages = new Set(["home", "chrome"]);
  function referringPages(slug) {
    const path = "/" + slug,
      hits = [];
    function references(v) {
      if (typeof v === "string") {
        const relative = v.replace(/^https:\/\/jiangxiai\.top(?=\/)/, "");
        return relative.split(/[?#]/)[0] === path;
      }
      if (Array.isArray(v)) return v.some(references);
      if (v && typeof v === "object") return Object.values(v).some(references);
      return false;
    }
    for (const item of pages)
      if (item.slug !== slug && references(item)) hits.push(item.slug);
    return hits;
  }
  const moveSection = (d) =>
    modifyPage((p) => {
      const i = p.sections.findIndex((s) => s.key === section.key),
        j = i + d;
      if (j >= 0 && j < p.sections.length)
        [p.sections[i], p.sections[j]] = [p.sections[j], p.sections[i]];
    });
  const move = (d) => {
    const next = clone(section);
    if (!moveEntry(next, entry.key, d)) {
      setProblem(
        "正文结构只能在同一父节点内移动；切换到原有顺序，或通过完整导入修改布局。"
      );
      return;
    }
    setProblem("");
    modifyPage((p) => {
      p.sections[p.sections.findIndex((s) => s.key === next.key)] = next;
    });
  };
  return (
    <div className="cc-content">
      <div className="cc-toolbar">
        <div>
          <h2>{config ? "站点配置" : "内容栏目"}</h2>
          <p>管理当前数据库中的页面、栏目和有序条目。</p>
        </div>
        <div className="cc-actions">
          <span className={dirty ? "cc-pill cc-unsaved cc-sync-state" : "cc-pill cc-sync-state"} role="status" aria-atomic="true">
            {dirty ? "有未保存更改" : "与数据库一致"}
          </span>
          <Button disabled={busy} onClick={reload}>
            重新读取
          </Button>
          <Button
            className="cc-primary"
            disabled={!dirty || busy}
            onClick={save}
          >
            保存更改
          </Button>
        </div>
      </div>
      {problem && (
        <p className="cc-warning" role="alert">
          {problem}
          <Button onClick={() => setProblem("")}>关闭</Button>
        </p>
      )}
      <div className={config ? "cc-workspace cc-single" : "cc-workspace"}>
        {!config && (
          <aside className="cc-pages" aria-label="页面列表">
            <div className="cc-list-heading">
              <strong>页面</strong>
              <Button onClick={() => start("page")}>新增页面</Button>
            </div>
            <label className="cc-field">
              <span>搜索页面</span>
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="标题或路径"
              />
            </label>
            <div className="cc-page-list">
              {list.map((p) => (
                <button
                  type="button"
                  key={p.slug}
                  className={
                    page?.slug === p.slug
                      ? "cc-list-item active"
                      : "cc-list-item"
                  }
                  aria-pressed={page?.slug === p.slug}
                  onClick={() => {
                    setPage(p.slug);
                    setSection("");
                    setEntry("");
                    setEntrySearch("");
                    setProblem("");
                  }}
                >
                  <strong>{p.title}</strong>
                  <span>
                    {getPath(p)} · {p.sections.length} 栏目
                  </span>
                </button>
              ))}
            </div>
            {!list.length && <p className="cc-note">未找到符合条件的页面。</p>}
          </aside>
        )}
        <div className="cc-editor">
          {!page && (
            <p className="cc-note">当前没有页面。请导入历史数据或新增页面。</p>
          )}
          {page && (
            <>
              <section className="cc-panel">
                <div className="cc-list-heading">
                  <div>
                    <span className="cc-overline">
                      {config ? "全站" : "页面"} · {page.slug}
                    </span>
                    <h3>{page.title || "未命名页面"}</h3>
                  </div>
                  {!config && (
                    <a
                      className="cc-button"
                      target="_blank"
                      rel="noopener noreferrer"
                      href={getPath(page)}
                    >
                      查看线上页面 ↗
                    </a>
                  )}
                </div>
                <div className="cc-fields">
                  <Field
                    label="页面标题"
                    value={page.title}
                    onChange={(v) => modifyPage((p) => (p.title = v))}
                    required
                  />
                  <Field
                    label="页面描述"
                    value={page.description}
                    onChange={(v) => modifyPage((p) => (p.description = v))}
                    multi
                  />
                </div>
                {config ? (
                  <ChromeEditor
                    page={page}
                    assets={assets}
                    change={(v) => modifyPage((p) => Object.assign(p, v))}
                  />
                ) : (
                  <MetaEditor
                    key={page.slug}
                    page={page}
                    onChange={(v) => modifyPage((p) => Object.assign(p, v))}
                  />
                )}
                {!basePages.has(page.slug) ? (
                  <Button
                    className="cc-danger-quiet"
                    onClick={() => {
                      const refs = referringPages(page.slug);
                      if (refs.length) {
                        setProblem(
                          "请先移除以下页面中指向该页面的链接，再删除：" +
                            refs.join("、")
                        );
                        return;
                      }
                      ask({
                        title: "删除页面？",
                        detail: `${page.title} 及其栏目和条目将从草稿移除。需保存后才会更新数据库。`,
                        danger: true,
                        label: "移除页面",
                        run: () => {
                          edit(
                            (m) =>
                              (m.pages = m.pages.filter(
                                (p) => p.slug !== page.slug
                              ))
                          );
                          setPage("home");
                        },
                      });
                    }}
                  >
                    删除页面
                  </Button>
                ) : null}
                <DraftPreview key={page.slug} page={page} assets={assets} />
              </section>
              <section className="cc-panel">
                <div className="cc-list-heading">
                  <h3>{config ? "页脚与公共内容" : "栏目管理"}</h3>
                  <Button onClick={() => start("section")}>新增栏目</Button>
                </div>
                <div className="cc-chips" role="group" aria-label="栏目">
                  {page.sections.map((s) => (
                    <button
                      type="button"
                      key={s.key}
                      aria-pressed={section?.key === s.key}
                      onClick={() => {
                        setSection(s.key);
                        setEntry("");
                        setProblem("");
                      }}
                    >
                      {s.title || s.key} <span>{s.entries.length}</span>
                    </button>
                  ))}
                </div>
                {section && (
                  <>
                    <div className="cc-inline">
                      <Field
                        label="栏目标题"
                        value={section.title}
                        onChange={(v) => modifySection((s) => (s.title = v))}
                      />
                      <div className="cc-actions">
                        <Button
                          disabled={page.sections[0] === section}
                          onClick={() => moveSection(-1)}
                          aria-label="上移栏目"
                        >
                          ↑
                        </Button>
                        <Button
                          disabled={page.sections.at(-1) === section}
                          onClick={() => moveSection(1)}
                          aria-label="下移栏目"
                        >
                          ↓
                        </Button>
                        <Button
                          className="cc-danger-quiet"
                          disabled={page.sections.length === 1}
                          onClick={() =>
                            ask({
                              title: "删除栏目？",
                              detail: `${section.title || section.key} 中的 ${
                                section.entries.length
                              } 个条目将一起移除。`,
                              danger: true,
                              label: "移除栏目",
                              run: () => {
                                modifyPage(
                                  (p) =>
                                    (p.sections = p.sections.filter(
                                      (s) => s.key !== section.key
                                    ))
                                );
                                setSection("");
                                setEntry("");
                              },
                            })
                          }
                        >
                          删除栏目
                        </Button>
                      </div>
                    </div>
                    <div className="cc-list-heading">
                      <div>
                        <strong>条目</strong>
                        <span className="cc-muted">
                          {" "}
                          · {section.entries.length} 条
                        </span>
                      </div>
                      <Button onClick={() => start("entry")}>新增条目</Button>
                    </div>
                    <div className="cc-fields">
                      <label className="cc-field">
                        <span>筛选条目</span>
                        <input
                          placeholder="标题、分类、日期或编号"
                          value={entrySearch}
                          onChange={(e) => setEntrySearch(e.target.value)}
                        />
                      </label>
                      <label className="cc-field">
                        <span>列表排序</span>
                        <select
                          value={sort}
                          onChange={(e) => setSort(e.target.value)}
                        >
                          <option value="stored">原有顺序</option>
                          <option value="name">按名称</option>
                          <option value="date">按日期</option>
                        </select>
                      </label>
                    </div>
                    <div className="cc-entry-list">
                      {filtered.map((e) => (
                        <button
                          type="button"
                          key={e.key}
                          aria-pressed={entry?.key === e.key}
                          className={
                            entry?.key === e.key
                              ? "cc-entry active"
                              : "cc-entry"
                          }
                          onClick={() => {
                            setEntry(e.key);
                            setProblem("");
                          }}
                        >
                          <span>{typeLabel(e.kind)}</span>
                          <strong>
                            {e.title || e.caption || e.alt || e.key}
                          </strong>
                          <small>
                            {e.key}
                            {e.date ? " · " + e.date : ""}
                          </small>
                        </button>
                      ))}
                    </div>
                    {!filtered.length && (
                      <p className="cc-note">没有匹配条目。</p>
                    )}
                    {entry && (
                      <div className="cc-entry-pane">
                        <div className="cc-list-heading">
                          <div>
                            <span className="cc-overline">
                              {typeLabel(entry.kind)}
                            </span>
                            <h4>{entry.title || entry.caption || entry.key}</h4>
                          </div>
                          <div className="cc-actions">
                            {entry.key !== "root" && (
                              <>
                                <Button
                                  disabled={
                                    sort !== "stored" ||
                                    section.entries[1] === entry
                                  }
                                  onClick={() => move(-1)}
                                  aria-label="上移条目"
                                >
                                  ↑
                                </Button>
                                <Button
                                  disabled={
                                    sort !== "stored" ||
                                    section.entries.at(-1) === entry
                                  }
                                  onClick={() => move(1)}
                                  aria-label="下移条目"
                                >
                                  ↓
                                </Button>
                                <Button
                                  className="cc-danger-quiet"
                                  onClick={() =>
                                    ask({
                                      title: "删除条目？",
                                      detail: `${
                                        entry.title || entry.key
                                      } 及其仅有的关联子条目（共 ${
                                        cascadeKeys(section, entry.key).length
                                      } 条）将从草稿移除。`,
                                      danger: true,
                                      label: "移除条目",
                                      run: () => {
                                        modifySection((s) =>
                                          removeEntry(s, entry.key)
                                        );
                                        setEntry("");
                                      },
                                    })
                                  }
                                >
                                  删除条目
                                </Button>
                              </>
                            )}
                          </div>
                        </div>
                        <EntryEditor
                          key={section.key + ":" + entry.key}
                          entry={entry}
                          assets={assets}
                          onChange={changeEntry}
                        />
                      </div>
                    )}
                  </>
                )}
              </section>
            </>
          )}
        </div>
      </div>
      {create && (
        <FormDialog onClose={() => setCreate(null)}>
          <form onSubmit={complete}>
            <h3>
              {create === "page"
                ? "新增页面"
                : create === "section"
                ? "新增栏目"
                : "新增条目"}
            </h3>
            <Field
              label={
                create === "page" ? "页面路径（不含前导斜杠）" : "唯一编号"
              }
              value={form.key}
              required
              onChange={(v) => setForm({ ...form, key: v })}
            />
            {create !== "entry" ? (
              <Field
                label={create === "page" ? "页面标题" : "栏目标题"}
                value={form.title}
                required
                onChange={(v) => setForm({ ...form, title: v })}
              />
            ) : (
              <label className="cc-field">
                <span>条目类型</span>
                <select
                  value={form.kind}
                  onChange={(e) => {
                    setNewKind(e.target.value);
                    setForm({
                      ...form,
                      kind: e.target.value,
                      key: makeKey(
                        e.target.value,
                        section.entries.map((e) => e.key)
                      ),
                    });
                  }}
                >
                  {kinds.map((k) => (
                    <option key={k} value={k}>
                      {typeLabel(k)}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {create === "page" && (
              <Field
                label="页面描述"
                value={form.description}
                multi
                onChange={(v) => setForm({ ...form, description: v })}
              />
            )}
            {problem && <p role="alert">{problem}</p>}
            <div className="cc-actions">
              <Button
                onClick={() => {
                  setCreate(null);
                  setProblem("");
                }}
              >
                取消
              </Button>
              <button className="cc-button cc-primary" type="submit">
                创建草稿
              </button>
            </div>
          </form>
        </FormDialog>
      )}
    </div>
  );
}
function MediaEditor({
  assets,
  openMigration,
  request,
  revision,
  onSaved,
  ask,
  dirty,
  busy,
  setBusy,
}) {
  const [form, setForm] = useState(null),
    [formError, setFormError] = useState("");
  const [query, setQuery] = useState(""),
    [state, setState] = useState("all"),
    [order, setOrder] = useState("name"),
    [selected, setSelected] = useState(""),
    [notice, setNotice] = useState("");
  const rows = assets.filter(
    (a) =>
      by([a.path, a.mime, a.sha256], query) &&
      (state === "all" || (state === "mapped") === !!a.url)
  );
  rows.sort((a, b) =>
    order === "size"
      ? b.size - a.size
      : order === "mapped"
      ? Number(!!b.url) - Number(!!a.url) || a.path.localeCompare(b.path)
      : a.path.localeCompare(b.path)
  );
  const asset = rows.find((a) => a.path === selected) || rows[0];
  async function mutate(body) {
    setBusy(true);
    setFormError("");
    setNotice("");
    try {
      await request("/api/admin/content/mutate", {
        method: "POST",
        revision,
        body,
      });
      await onSaved();
      setNotice("素材已通过服务端校验，数据库已更新。");
      setForm(null);
    } catch (e) {
      setFormError(errText(e));
    } finally {
      setBusy(false);
    }
  }
  function attach(e) {
    e.preventDefault();
    if (dirty) return;
    const path = form.path.trim(),
      fileId = form.fileId.trim();
    if (
      !/^\/img\/[a-zA-Z0-9._-]+\.(png|jpe?g|webp)$/i.test(path) ||
      !fileId ||
      fileId.length > 256
    ) {
      setFormError("请输入有效的 PNG/JPG/WebP 引用路径和 D1V 文件 ID");
      return;
    }
    const action = form.action;
    ask({
      title: action === "update" ? "确认替换素材？" : "确认登记素材？",
      detail:
        action === "update"
          ? "该路径对应的所有公开内容将使用新资源；服务端先验证公开文件、格式和哈希，不删除原文件。"
          : "服务端将匿名下载指定的 D1V 公开文件，计算哈希和大小。只有校验通过才写入数据库。",
      label: "确认并校验",
      run: () =>
        mutate({
          type: "asset",
          action,
          path,
          value: { fileId },
          ...(action === "update" ? { confirmReplace: true } : {}),
        }),
    });
  }
  return (
    <div className="cc-stack">
      <div className="cc-toolbar">
        <div>
          <h2>媒体资源</h2>
          <p>管理经过 SHA-256 验证的原始图片、公共存储映射及内容引用。</p>
        </div>
        <div className="cc-actions">
          <span className="cc-pill">
            {assets.filter((a) => a.url).length} / {assets.length} 已映射
          </span>
          <Button
            className="cc-primary"
            disabled={dirty || busy}
            onClick={() => {
              setFormError("");
              setForm({ action: "create", path: "/img/", fileId: "" });
            }}
          >
            登记 D1V 素材
          </Button>
        </div>
      </div>
      <div className="cc-fields">
        <label className="cc-field">
          <span>搜索媒体</span>
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="文件名、类型或哈希"
          />
        </label>
        <label className="cc-field">
          <span>存储状态</span>
          <select value={state} onChange={(e) => setState(e.target.value)}>
            <option value="all">全部素材</option>
            <option value="mapped">已映射公共 URL</option>
            <option value="local">尚未映射</option>
          </select>
        </label>
        <label className="cc-field">
          <span>素材排序</span>
          <select value={order} onChange={(e) => setOrder(e.target.value)}>
            <option value="name">按文件名</option>
            <option value="size">按大小（降序）</option>
            <option value="mapped">已迁移优先</option>
          </select>
        </label>
      </div>
      <div className="cc-media-workspace">
        <section className="cc-panel">
          <h3>素材库 · {rows.length}</h3>
          <div className="cc-media-grid">
            {rows.map((a) => (
              <button
                type="button"
                aria-pressed={asset?.path === a.path}
                key={a.path}
                className="cc-media-item"
                onClick={() => {
                  setSelected(a.path);
                  setNotice("");
                }}
              >
                {safeHref(a.url || a.path, true) && (
                  <img src={a.url || a.path} alt="" loading="lazy" />
                )}
                <strong>{a.path.split("/").at(-1)}</strong>
                <small>
                  {a.url ? "D1V 映射" : "本地待迁移"} · {formatBytes(a.size)}
                </small>
              </button>
            ))}
          </div>
          {!rows.length && <p>没有匹配素材。</p>}
        </section>
        {asset && (
          <aside className="cc-panel cc-media-detail">
            <h3>{asset.path.split("/").at(-1)}</h3>
            {safeHref(asset.url || asset.path, true) && (
              <img
                className="cc-media-preview"
                src={asset.url || asset.path}
                alt={asset.path}
              />
            )}
            <dl>
              <dt>引用路径</dt>
              <dd>{asset.path}</dd>
              <dt>类型 / 大小</dt>
              <dd>
                {asset.mime} · {formatBytes(asset.size)}
              </dd>
              <dt>SHA-256</dt>
              <dd>
                <code>{asset.sha256}</code>
              </dd>
              <dt>文件 ID</dt>
              <dd>{asset.fileId || "尚未映射"}</dd>
              <dt>公共地址</dt>
              <dd>{asset.url || "当前使用兼容原站资源"}</dd>
            </dl>
            <div className="cc-actions">
              <Button
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(asset.path);
                    setNotice("已复制内容引用路径");
                  } catch {
                    setNotice("复制未成功，请手动选择路径。");
                  }
                }}
              >
                复制引用路径
              </Button>
              {asset.url && (
                <Button
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(asset.url);
                      setNotice("已复制公共地址");
                    } catch {
                      setNotice("复制失败");
                    }
                  }}
                >
                  复制公共 URL
                </Button>
              )}
            </div>
            <p role="status">{notice}</p>
            <div className="cc-actions">
              <Button
                disabled={
                  dirty ||
                  busy ||
                  !/^\/img\/.*\.(png|jpe?g|webp)$/i.test(asset.path)
                }
                onClick={() => {
                  setFormError("");
                  setForm({ action: "update", path: asset.path, fileId: "" });
                }}
              >
                替换 D1V 素材
              </Button>
              <Button
                className="cc-danger-quiet"
                disabled={dirty || busy}
                onClick={() =>
                  ask({
                    title: "删除素材记录？",
                    detail:
                      "仅删除未被内容引用的素材记录，不删除 D1V 的远端原文件。若仍有引用，服务端会拒绝。",
                    danger: true,
                    label: "删除素材记录",
                    run: () =>
                      mutate({
                        type: "asset",
                        action: "delete",
                        path: asset.path,
                        confirmDeletes: true,
                      }),
                  })
                }
              >
                删除素材记录
              </Button>
            </div>
          </aside>
        )}
      </div>
      <section className="cc-panel">
        <h3>更新存储映射</h3>
        <p>
          已有图片只按校验后的清单接入 D1V Storage，不接受浏览器填入任意外部 URL
          或访问密钥。图片引用可以在内容条目内更换；涉及迁移请先验证校验表，再确认导入。
        </p>
        <Button onClick={openMigration}>打开数据导入</Button>
      </section>
      {dirty && (
        <p className="cc-warning">请先处理内容草稿，再修改素材记录。</p>
      )}
      {formError && !form && (
        <p className="cc-warning" role="alert">
          {formError}
        </p>
      )}
      {form && (
        <FormDialog onClose={() => setForm(null)}>
          <form onSubmit={attach}>
            <h3>{form.action === "update" ? "替换素材" : "登记素材"}</h3>
            <p className="cc-note">
              先在授权的 D1V Storage 工作流程添加图片，填写公开文件
              ID。此表单不接受密钥、URL 或未校验的图片。
            </p>
            <Field
              label="内容引用路径"
              value={form.path}
              disabled={form.action === "update"}
              onChange={(path) => setForm({ ...form, path })}
            />
            <Field
              label="D1V 公开文件 ID"
              required
              value={form.fileId}
              onChange={(fileId) => setForm({ ...form, fileId })}
            />
            {formError && (
              <p role="alert" className="cc-warning">
                {formError}
              </p>
            )}
            <div className="cc-actions">
              <Button onClick={() => setForm(null)}>取消</Button>
              <button type="submit" className="cc-button cc-primary">
                校验素材
              </button>
            </div>
          </form>
        </FormDialog>
      )}
    </div>
  );
}
async function jsonFile(file) {
  if (!file || file.size > 1024 * 1024)
    throw new Error("请选择不超过 1MB 的 JSON 文件");
  const bytes = await file.arrayBuffer();
  let payload;
  try {
    payload = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new Error("无效的 JSON 文件");
  }
  let digest = "";
  if (globalThis.crypto?.subtle)
    digest = Array.from(
      new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))
    )
      .map((v) => v.toString(16).padStart(2, "0"))
      .join("");
  return { payload, digest, name: file.name };
}
function Migration({ snapshot, request, ask, onSaved, dirty, busy, setBusy }) {
  const [mode, setMode] = useState(snapshot.revision ? "community" : "seed"),
    [file, setFile] = useState(null),
    [storageMode, setStorageMode] = useState("d1v"),
    [preview, setPreview] = useState(null),
    [verified, setVerified] = useState(false),
    [msg, setMsg] = useState(""),
    [err, setErr] = useState("");
  const revision = snapshot.revision;
  useEffect(() => {
    setPreview(null);
    setVerified(false);
  }, [mode, file, storageMode, revision]);
  const body = () => ({
    ...(mode === "community" ? { mode: "community-hub-v2" } : mode === "seed" ? { seed: true } : { manifest: file?.payload }),
    ...(mode === "seed" ? { mode: storageMode } : {}),
  });
  const partnerMode = mode === "partners";
  const endpoint = partnerMode ? "/api/admin/content/partner-rosters/" : "/api/admin/content/import/";
  async function choose(f) {
    setErr("");
    setMsg("");
    try {
      const value = await jsonFile(f);
      if (value.payload?.version !== 1 || !Array.isArray(value.payload.pages))
        throw new Error("需要包含 version:1 和 pages 数组的内容清单");
      setFile(value);
    } catch (error) {
      setFile(null);
      setErr(error.message);
    }
  }
  async function validate() {
    if (busy || dirty || (mode === "file" && !file)) return;
    setBusy(true);
    setErr("");
    setMsg("");
    setPreview(null);
    setVerified(false);
    try {
      const p = await request(endpoint + "preview", {
        method: "POST",
        revision,
        body: partnerMode ? {} : body(),
      });
      setPreview(p);
      setMsg(
        p.unchanged
          ? "清单与现有数据库一致"
          : "验证通过。尚未修改数据库，请审查下方变更。"
      );
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  }
  async function commit() {
    if (!preview || !verified || busy || dirty) return;
    setBusy(true);
    setErr("");
    setMsg("");
    try {
      await request(endpoint + "commit", {
        method: "POST",
        revision,
        body: {
          ...(!partnerMode ? {...body(), confirmDeletes:true} : {}),
          previewDigest: preview.previewDigest,
          confirm: true,
        },
      });
      await onSaved();
      setPreview(null);
      setVerified(false);
      setMsg("导入成功，已重新从数据库读取实际结果。");
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="cc-stack">
      <div className="cc-toolbar">
        <div>
          <h2>数据导入</h2>
          <p>先校验清单、查看差异及受影响记录，再进行明确的提交确认。</p>
        </div>
        <span className="cc-pill">受保护的写入</span>
      </div>
      {dirty && (
        <p className="cc-warning">
          内容编辑器有未保存的草稿。请先保存或放弃草稿，再执行导入。
        </p>
      )}
      <section className="cc-panel">
        <h3>1. 选择数据来源</h3>
        <div className="cc-choice">
          <label>
            <input type="radio" checked={partnerMode} disabled={!revision || busy} onChange={() => setMode("partners")} />
            仅添加 D1V 合作伙伴 <span>只检查首页与关于社区两处名单；保留其他内容和素材。</span>
          </label>
          <label>
            <input type="radio" checked={mode === "community"} disabled={!revision || busy} onChange={() => setMode("community")} />
            升级为社区版 <span>推荐用于已有数据库。保留未涉及的编辑和图片映射；发生冲突时不写入。</span>
          </label>
          <label>
            <input
              type="radio"
              checked={mode === "seed"} disabled={busy}
              onChange={() => setMode("seed")}
            />
            内置社区清单 <span>适用于空库；已有数据请优先使用社区升级</span>
          </label>
          <label>
            <input
              type="radio"
              checked={mode === "file"} disabled={busy}
              onChange={() => setMode("file")}
            />
            选择 JSON 文件 <span>使用审阅后的内容清单替换</span>
          </label>
        </div>
        {mode === "file" && (
          <label className="cc-field">
            <span>内容清单文件</span>
            <input
              type="file"
              accept=".json,application/json"
              onChange={(e) => choose(e.target.files?.[0])}
            />
          </label>
        )}
        {mode === "file" && file && (
          <dl>
            <dt>文件</dt>
            <dd>{file.name}</dd>
            <dt>SHA-256</dt>
            <dd>
              <code>{file.digest || "由服务端校验"}</code>
            </dd>
          </dl>
        )}
        {mode === "seed" && (
          <label className="cc-field">
            <span>媒体迁移模式</span>
            <select
              value={storageMode}
              onChange={(e) => setStorageMode(e.target.value)}
            >
              <option value="d1v">D1V Storage（服务器已核验映射）</option>
              <option value="local">本地兼容模式（仅开发环境）</option>
            </select>
          </label>
        )}
        <p className="cc-note">
          D1V
          模式只使用服务器端已验证的完整存储映射。若缺失，请先运行经过授权的图片迁移工具。不接受浏览器上传映射清单、任意
          URL 或密钥；自定义内容清单保留当前校验后的素材库。
        </p>
        <Button
          className="cc-primary"
          disabled={busy || dirty || (mode === "file" && !file)}
          onClick={validate}
        >
          验证并预览
        </Button>
      </section>
      <section className="cc-panel">
        <h3>2. 审查校验与差异</h3>
        {preview ? (
          <>
            <p className="cc-note">仅预览，没有写入。</p>
            {partnerMode && <ul aria-label="伙伴名单变更">
              {preview.targets?.map(t => <li key={t.path}><code>{t.path}</code>：{t.before} → {t.after}，{t.change === "append" ? "追加 D1V（https://d1v.ai/）" : "已存在，不更改"}</li>)}
            </ul>}
            <div className="cc-count-grid">
              {Object.entries(preview.counts || {}).map(([name, value]) => (
                <div key={name}>
                  <strong>{value}</strong>
                  <span>{groupLabels[name] || name}</span>
                  <small>
                    当前 {snapshot.counts?.[name] ?? 0} → 导入后 {value}
                  </small>
                </div>
              ))}
            </div>
            <p>
              将移除：
              {plural(
                Object.fromEntries(
                  Object.entries(preview.removed || {}).map(([k, v]) => [
                    k,
                    Array.isArray(v) ? v.length : v,
                  ])
                )
              ) || "无"}
              。{preview.unchanged ? " 无变化。" : ""}
            </p>
            {mode === "community" && !preview.unchanged && (
              <p className="cc-note">升级所移除的首页相册引用会归档至发起人专页；不会删除任何图片文件或存储对象。</p>
            )}
            {Object.values(preview.removed || {}).some(
              (v) => Array.isArray(v) && v.length > 0
            ) && (
              <details className="cc-details">
                <summary>查看具体待删除的页面、栏目和条目</summary>
                {Object.entries(preview.removed)
                  .filter(([, v]) => Array.isArray(v) && v.length > 0)
                  .map(([k, v]) => (
                    <div key={k}>
                      <strong>
                        {groupLabels[k] || k} · {v.length}
                      </strong>
                      <ul>
                        {v.map((item, i) => (
                          <li key={i}>
                            {typeof item === "string"
                              ? item
                              : JSON.stringify(item)}
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}
              </details>
            )}
            <dl>
              <dt>当前基线版本</dt>
              <dd>
                <code>{preview.revision || revision || "未初始化"}</code>
              </dd>
              <dt>预览校验摘要</dt>
              <dd>
                <code>{preview.previewDigest}</code>
              </dd>
            </dl>
            <label className="cc-check">
              <input
                type="checkbox"
                checked={verified}
                onChange={(e) => setVerified(e.target.checked)}
              />
              我已核对来源、数量、删除范围和校验摘要，同意将这份清单应用到当前数据库。
            </label>
            <Button
              className="cc-primary"
              disabled={busy || dirty || !verified || (partnerMode && preview.unchanged)}
              onClick={() =>
                ask({
                  title: "确认导入数据？",
                  detail:
                    "导入会在服务端重新核对版本和摘要。若基线变动或校验失败，将拒绝写入，不会覆盖其他管理员的更改。",
                  label: "确认导入",
                  run: commit,
                })
              }
            >
              确认导入
            </Button>
          </>
        ) : (
          <p className="cc-note">请选择已审阅的清单并点击“验证并预览”。</p>
        )}
      </section>
      {err && (
        <p className="cc-warning" role="alert">
          {err}
        </p>
      )}
      {msg && (
        <p className="cc-success" role="status">
          {msg}
        </p>
      )}
    </div>
  );
}
export default function ContentConsole({ tab = "content", ownerId, onTab }) {
  const [snapshot, setSnapshot] = useState(null),
    [draft, setDraft] = useState(null),
    [dirty, setDirty] = useState(false),
    [busy, setBusy] = useState(true),
    [message, setMessage] = useState(""),
    [error, setError] = useState(""),
    [confirm, setConfirm] = useState(null),
    [owner, setOwner] = useState(ownerId),
    [localTab, setLocalTab] = useState(null);
  const blocker = useBlocker(({ nextLocation }) => {
    if (!dirty) return false;
    const nextTab =
      new URLSearchParams(nextLocation.search).get("tab") || "members";
    return (
      nextLocation.pathname !== "/admin" ||
      ![
        "content",
        "config",
        "settings",
        "media",
        "assets",
        "migration",
        "import",
      ].includes(nextTab)
    );
  });
  const generation = useRef(0),
    mounted = useRef(true);
  useEffect(() => {
    setLocalTab(null);
  }, [tab]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    const fn = (e) => {
      if (dirty) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", fn);
    return () => window.removeEventListener("beforeunload", fn);
  }, [dirty]);
  const request = async (
    path,
    { method = "GET", revision, body, ownerOverride, signal } = {}
  ) => {
    const headers = { Accept: "application/json" };
    if (ownerOverride || owner) headers["X-Profile-Owner"] = ownerOverride || owner;
    if (method !== "GET") {
      headers["Content-Type"] = "application/json";
      headers["If-Match"] = '"' + (revision || "uninitialized") + '"';
    }
    const response = await fetch(path, {
      method,
      credentials: "same-origin",
      cache: "no-store",
      signal,
      headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    let data;
    try {
      data = await response.json();
    } catch {
      data = {};
    }
    if (!response.ok) {
      const e = new Error("请求未成功（HTTP " + response.status + "）");
      e.status = response.status;
      e.data = data;
      throw e;
    }
    return data;
  };
  async function load(signal) {
    const gen = ++generation.current;
    const account = ownerId || (await request("/api/admin/me", { signal })).user.id;
    if (gen !== generation.current || !mounted.current) return;
    setOwner(account);
    const data = await request("/api/admin/content", { signal, ownerOverride: account });
    if (gen !== generation.current || !mounted.current) return;
    if (!Array.isArray(data.manifest?.pages) || !Array.isArray(data.assets))
      throw new Error("内容服务返回了无效的管理数据");
    setSnapshot(data);
    setDraft(clone(data.manifest));
    setDirty(false);
    setError("");
  }
  useEffect(() => {
    setSnapshot(null);
    setDraft(null);
    setBusy(true);
    setError("");
    const controller = new AbortController();
    load(controller.signal)
      .catch((e) => !controller.signal.aborted && setError(errText(e)))
      .finally(() => !controller.signal.aborted && setBusy(false));
    return () => {
      controller.abort();
      generation.current++;
    };
  }, [ownerId]);
  function edit(fn) {
    setDraft((m) => {
      if (!m) return m;
      const next = clone(m);
      fn(next);
      return next;
    });
    setDirty(true);
    setMessage("");
  }
  async function refresh() {
    setBusy(true);
    setError("");
    try {
      await load();
      setMessage("已重新读取数据库内容");
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  }
  const reload = () =>
    dirty
      ? setConfirm({
          title: "放弃当前草稿？",
          detail: "重新读取将放弃尚未保存的编辑。",
          label: "重新读取",
          run: refresh,
        })
      : refresh();
  async function persist(confirmDeletes = false) {
    if (busy || !dirty) return;
    setBusy(true);
    setError("");
    setMessage("");
    const currentOwner = owner;
    try {
      await request("/api/admin/content", {
        method: "PUT",
        revision: snapshot.revision,
        body: { manifest: draft, confirmDeletes },
        ownerOverride: currentOwner,
      });
      await load();
      setMessage("保存成功 · 已从数据库核实最新版本");
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  }
  function save() {
    const diff = changeCounts(snapshot.manifest, draft);
    if (Object.values(diff.removed).some(Boolean))
      setConfirm({
        title: "确认保存并删除？",
        detail:
          "将永久移除：" + plural(diff.removed) + "。该操作影响公开内容。",
        danger: true,
        label: "保存并删除",
        run: () => persist(true),
      });
    else persist();
  }
  const effective = localTab || tab;
  return (
    <div className="cc-console" aria-busy={busy}>
      {error && (
        <div className="cc-warning" role="alert">
          {error}
        </div>
      )}
      {message && (
        <div className="cc-success" role="status">
          {message}
        </div>
      )}
      {!snapshot || !draft ? (
        <section className="cc-panel">
          {busy ? <PanelLoading title={{ content: "内容栏目", config: "站点配置", media: "媒体资源", migration: "数据导入" }[tab] || "内容管理"} /> :
            <><h2>内容管理</h2><p>无法读取数据库内容。</p></>}
          {!busy && <Button onClick={refresh}>重试</Button>}
        </section>
      ) : (
        <fieldset className="cc-console-fieldset" disabled={busy}>
          {effective === "content" ||
          effective === "config" ||
          effective === "settings" ? (
            <ContentEditor
              draft={draft}
              assets={snapshot.assets}
              tab={effective}
              edit={edit}
              ask={setConfirm}
              busy={busy}
              dirty={dirty}
              save={save}
              reload={reload}
            />
          ) : effective === "media" || effective === "assets" ? (
            <MediaEditor
              assets={snapshot.assets}
              request={request}
              revision={snapshot.revision}
              onSaved={load}
              ask={setConfirm}
              dirty={dirty}
              busy={busy}
              setBusy={setBusy}
              openMigration={() => {
                if (onTab) onTab("migration");
                else setLocalTab("migration");
              }}
            />
          ) : (
            <Migration
              snapshot={snapshot}
              request={request}
              ask={setConfirm}
              onSaved={load}
              dirty={dirty}
              busy={busy}
              setBusy={setBusy}
            />
          )}
        </fieldset>
      )}
      <Confirm value={confirm} onClose={() => setConfirm(null)} />
      {blocker.state === "blocked" && (
        <Confirm
          value={{
            title: "尚有未保存的草稿",
            detail: "离开内容管理将丢弃未保存的公开内容编辑。",
            label: "放弃草稿并离开",
            danger: true,
            run: () => blocker.proceed(),
          }}
          onClose={(accepted) => {
            if (!accepted) blocker.reset();
          }}
        />
      )}
    </div>
  );
}
