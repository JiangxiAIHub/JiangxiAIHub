// Chooses a decorative icon for a rendered content node, purely from what the
// renderer already knows (tag, class names, ancestors and the node's own text).
// Stored content is never changed; icons are aria-hidden so visible text and
// accessible names stay the same. Deterministic, so SSR and hydration match.

export type IconAncestor = { tag: string; cls: Set<string> };
export type IconChoice = { name: string; tone: "accent" | "inherit" };

type Table = [RegExp, string][];
const pick = (text: string, table: Table, fallback: string | null) => {
  for (const [re, name] of table) if (re.test(text)) return name;
  return fallback;
};

const statTable: Table = [
  [/城市|片区|范围|籍贯/, "map-pin"],
  [/时间|发起|登记/, "calendar"],
  [/公益|营利/, "heart"],
  [/全部实录/, "archive"],
  [/笔记/, "file-text"],
  [/实录|交流/, "message-circle"],
  [/见闻/, "globe"],
  [/一人公司/, "briefcase"],
  [/沙龙|人物/, "users"],
  [/条目|社区/, "building"],
  [/纽带/, "link"],
  [/入口/, "compass"],
  [/研发|经验/, "code"],
  [/方向/, "target"],
  [/信息源/, "rss"],
  [/分类|领域/, "layers"],
  [/平台/, "zap"],
  [/页面/, "book"],
  [/版本/, "tag"],
];
const sectionTable: Table = [
  [/交流实录/, "message-circle"],
  [/探讨方向/, "compass"],
  [/现场/, "camera"],
  [/城市/, "map-pin"],
  [/问题|如何参与/, "help-circle"],
  [/开始/, "rocket"],
  [/走访/, "map"],
  [/模式/, "layers"],
  [/政策/, "landmark"],
  [/模板/, "clipboard"],
  [/复盘/, "wrench"],
  [/项目说明/, "book"],
  [/初衷/, "pen"],
  [/足迹/, "flag"],
  [/团队/, "users"],
  [/共建/, "link"],
  [/来源/, "rss"],
  [/交流|探讨/, "message-circle"],
];
const footerTable: Table = [
  [/关于/, "book"],
  [/生态/, "compass"],
  [/方案/, "lightbulb"],
  [/交流|连接|友情/, "link"],
];
const pathTable: Table = [
  [/OPC|一人公司/, "briefcase"],
  [/城市/, "map-pin"],
  [/方案|共创/, "lightbulb"],
  [/交流|加入/, "users"],
];
const factTable: Table = [
  [/位置/, "map-pin"],
  [/路径/, "route"],
  [/主体/, "users"],
  [/成本|费/, "wallet"],
  [/方向/, "compass"],
  [/空间/, "building"],
  [/赋能|扶持/, "zap"],
  [/政策/, "landmark"],
];
const branchTable: Table = [
  [/创业/, "briefcase"],
  [/城市/, "map-pin"],
  [/项目|赛事/, "rocket"],
  [/技能|实操/, "wrench"],
  [/核心/, "star"],
  [/学习/, "graduation-cap"],
];

const has = (a: IconAncestor | undefined, c: string) => !!a && a.cls.has(c);
const within = (anc: IconAncestor[], c: string) =>
  anc.some((a) => a.cls.has(c));

export function chooseIcon(
  tag: string,
  cls: Set<string>,
  anc: IconAncestor[],
  text: () => string
): IconChoice | null {
  const parent = anc[anc.length - 1];
  const grand = anc[anc.length - 2];
  const accent = (name: string | null): IconChoice | null =>
    name ? { name, tone: "accent" } : null;
  const inherit = (name: string | null): IconChoice | null =>
    name ? { name, tone: "inherit" } : null;

  // Stat strips: icon goes in front of the label, never the number.
  if (
    tag === "span" &&
    (cls.has("tal-stat-label") ||
      ["opc-stat", "news-stat", "changelog-stat"].some((c) => has(parent, c)) ||
      (parent?.tag === "li" && has(grand, "hero-stats")))
  )
    return accent(pick(text(), statTable, "sparkles"));

  // Section eyebrows and talent section titles.
  if (cls.has("section-tag"))
    return inherit(pick(text(), sectionTable, "sparkles"));
  if (cls.has("tal-section-title"))
    return accent(
      pick(
        text(),
        [
          [/芯片|算力/, "cpu"],
          [/机器人|具身/, "bot"],
          [/文娱|渲染/, "video"],
          [/空间|AR/, "box"],
        ],
        "sparkles"
      )
    );

  // Dates, sources and authors in card/article meta rows.
  if (
    tag === "time" &&
    (within(anc, "proof-meta") || has(parent, "article-meta"))
  )
    return inherit("calendar");
  if (cls.has("milestone-year") || cls.has("cl-date"))
    return inherit("calendar");
  if (cls.has("cl-version")) return inherit("tag");
  if (cls.has("article-badge")) return inherit("pen");
  if (tag === "span" && has(parent, "article-meta"))
    return inherit(
      pick(
        text(),
        [
          [/^\s*来源/, "newspaper"],
          [/^\s*作者/, "user"],
        ],
        null
      )
    );
  if (cls.has("proof-pillar-badge"))
    return inherit(
      cls.has("gov") ? "landmark" : cls.has("tech") ? "rocket" : "briefcase"
    );
  if (tag === "strong" && has(parent, "article-lead")) return accent("book");

  // Homepage hero, city block, FAQ, CTA rows.
  if (tag === "strong" && has(parent, "hero-founder")) return inherit("user");
  if (tag === "span" && (has(parent, "city-tags") || within(anc, "city-tags")))
    return accent(/社群/.test(text()) ? "users" : "map-pin");
  if (tag === "span" && has(parent, "hero-city-rail")) return accent("map-pin");
  if (tag === "h4" && has(parent, "city-block"))
    return accent(/开放/.test(text()) ? "plus-circle" : "check-circle");
  if (tag === "strong" && parent?.tag === "li" && within(anc, "city-rights"))
    return accent(
      pick(
        text(),
        [
          [/工具/, "package"],
          [/协同|同行/, "users"],
        ],
        "lightbulb"
      )
    );
  if (tag === "h3" && within(anc, "faq-item")) return accent("help-circle");
  if (tag === "strong" && within(anc, "cta-path"))
    return accent(pick(text(), pathTable, "sparkles"));
  if (cls.has("qr-eyebrow")) return inherit("message-circle");
  if (tag === "strong" && has(parent, "kb-text")) return accent("book");
  if (cls.has("cta-response")) return accent("clock");
  if (tag === "strong" && has(parent, "home-partners-copy"))
    return accent("users");
  if (tag === "span" && has(parent, "official-partners-copy"))
    return inherit("check-circle");
  if (cls.has("logos-label")) return accent("building");
  if (tag === "span" && has(parent, "gallery-foot")) return accent("camera");

  // Footer.
  if (tag === "h5" && has(parent, "footer-col"))
    return accent(pick(text(), footerTable, "link"));
  if (tag === "strong" && has(parent, "friend-links")) return accent("link");

  // Notes and disclaimers.
  if (cls.has("privacy-note")) return inherit("lock");
  if (cls.has("verification-note")) return inherit("shield-check");
  if (
    ["hero-data-note", "source-note", "footer-disclaimer"].some((c) =>
      cls.has(c)
    )
  )
    return inherit("info");

  // OPC page.
  if (cls.has("opc-space-loc")) return inherit("map");
  if (cls.has("opc-deep-type")) return inherit("tag");
  if (tag === "strong" && within(anc, "opc-deep-facts"))
    return accent(pick(text(), factTable, "sparkles"));
  if (tag === "h4" && has(parent, "opc-deep-eval")) return accent("eye");
  if (tag === "strong" && within(anc, "opc-deep-eval"))
    return accent(/关注/.test(text()) ? "alert-circle" : "thumbs-up");
  if (cls.has("fact-stamp"))
    return inherit(/连接/.test(text()) ? "link" : "landmark");
  if (cls.has("demand-badge")) return inherit("clipboard");
  if (tag === "dt" && within(anc, "template-fields"))
    return accent(
      pick(
        text(),
        [
          [/目标/, "target"],
          [/条件/, "list-checks"],
        ],
        "check-circle"
      )
    );

  // Solutions page.
  if (tag === "strong" && parent?.tag === "li" && has(grand, "service-steps"))
    return accent(
      pick(
        text(),
        [
          [/梳理/, "search"],
          [/演练/, "code"],
        ],
        "refresh"
      )
    );
  if (tag === "h3" && has(parent, "solution"))
    return accent(
      pick(
        text(),
        [
          [/搜索|GEO/, "search"],
          [/智能体/, "bot"],
          [/视频/, "video"],
          [/高校/, "graduation-cap"],
          [/团队|技能/, "users"],
        ],
        "lightbulb"
      )
    );

  // Ecosystem page.
  if (tag === "span" && parent?.tag === "a" && within(anc, "eco-map-branches"))
    return accent(pick(text(), branchTable, "sparkles"));
  if (cls.has("eco-brand-tag"))
    return inherit(pick(text(), branchTable, "sparkles"));
  if (cls.has("eco-brand-relation")) return inherit("link");

  // About page.
  if (tag === "span" && parent?.tag === "li" && has(grand, "about-points"))
    return accent(
      pick(
        text(),
        [
          [/利他/, "heart"],
          [/长期/, "clock"],
        ],
        "map-pin"
      )
    );
  if (tag === "h4" && has(parent, "track"))
    return accent(
      pick(
        text(),
        [
          [/AIGC/, "sparkles"],
          [/智能体/, "bot"],
        ],
        "wrench"
      )
    );
  if (cls.has("role") && within(anc, "member")) return accent("briefcase");
  if (cls.has("partner-benefit")) return accent("sparkles");
  if (tag === "h3" && has(parent, "partner-card"))
    return accent(
      pick(
        text(),
        [
          [/活动/, "calendar"],
          [/技术/, "code"],
          [/高校/, "graduation-cap"],
        ],
        "message-circle"
      )
    );

  // Talents page.
  if (cls.has("tal-role")) return accent("briefcase");
  if (cls.has("tal-origin")) return accent("map-pin");

  // AI daily page.
  if (tag === "h4" && has(parent, "src-card"))
    return accent(
      pick(
        text(),
        [
          [/开源|开发者/, "code"],
          [/研究/, "book"],
          [/产业/, "globe"],
        ],
        "newspaper"
      )
    );
  if (tag === "strong" && has(parent, "aidaily-boundary"))
    return accent("shield-check");

  return null;
}
