import { useEffect, useRef, useState } from "react";
import { safeHref } from "./safe-attributes";
import type { GalleryPhoto } from "./content-model";

const categories = [
  ["all", "全部"],
  ["city", "城市 AI 圈"],
  ["ganke", "赣客松 / OPC"],
  ["enterprise", "企业 / 培训"],
  ["campus", "高校 / 党政"],
  ["ecosystem", "生态 / 大厂"],
] as const;
const pageSize = 9;

export function Gallery({ photos }: { photos: GalleryPhoto[] }) {
  const [category, setCategory] = useState<string>("all");
  const [didFilter, setDidFilter] = useState(false);
  const [limit, setLimit] = useState(pageSize);
  const [index, setIndex] = useState<number | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  const matches = photos.filter(
    (p) => category === "all" || p.category === category
  );
  const visible = matches.slice(0, limit);
  const selected = index === null ? null : visible[index];
  const isOpen = selected != null;
  const move = (n: number) =>
    setIndex((i) =>
      i === null ? i : (i + n + visible.length) % visible.length
    );
  useEffect(() => {
    const node = dialog.current;
    if (!node || !isOpen) return;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    node.showModal();
    return () => {
      if (node.open) node.close();
      document.body.style.overflow = overflow;
      opener.current?.focus({ preventScroll: true });
    };
  }, [isOpen]);
  return (
    <>
      <div
        className="gallery-filters"
        id="galleryFilters"
        role="group"
        aria-label="按主题筛选活动照片"
      >
        {categories.map(([key, label]) => (
          <button
            type="button"
            key={key}
            className={`g-filter${category === key ? " active" : ""}`}
            aria-pressed={category === key}
            onClick={() => {
              setDidFilter(true);
              setCategory(key);
              setLimit(pageSize);
            }}
          >
            {label}
          </button>
        ))}
      </div>
      <p className="jx-result-count" role="status">
        <span
          key={category}
          className={didFilter ? "jx-filter-receipt" : undefined}
        >
          已显示 {visible.length} 组，共 {matches.length} 组现场记录
        </span>
      </p>
      <div className="gallery-grid" id="galleryGrid">
        {visible.map((photo, n) => (
          <figure className="g-item" key={photo.src} data-cat={photo.category}>
            <picture>
              <img
                src={safeHref(photo.src, true) ? photo.src : undefined}
                alt={photo.alt}
                loading="lazy"
              />
            </picture>
            <figcaption>
              <span className="g-tag">{photo.tag}</span>
              {photo.caption}
            </figcaption>
            <button
              className="photo-opener"
              type="button"
              aria-label={`查看大图：${photo.alt}`}
              onClick={(e) => {
                opener.current = e.currentTarget;
                setIndex(n);
              }}
            />
          </figure>
        ))}
      </div>
      {limit < matches.length && (
        <div className="gallery-loadmore" id="galleryLoadmore">
          <button
            className="btn"
            id="loadMoreBtn"
            type="button"
            onClick={() => setLimit((l) => l + pageSize)}
          >
            加载更多 <span aria-hidden="true">↓</span>
          </button>
        </div>
      )}
      <dialog
        className="lightbox"
        id="lightbox"
        ref={dialog}
        aria-label="活动照片预览"
        onCancel={(e) => {
          e.preventDefault();
          setIndex(null);
        }}
        onClick={(e) => {
          if (e.target === e.currentTarget) setIndex(null);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
            e.preventDefault();
            move(e.key === "ArrowRight" ? 1 : -1);
          }
        }}
      >
        <button
          type="button"
          className="lb-close"
          aria-label="关闭"
          onClick={() => setIndex(null)}
        >
          <span aria-hidden="true" />
        </button>
        <button
          type="button"
          className="lb-prev"
          aria-label="上一张"
          onClick={() => move(-1)}
        >
          <span aria-hidden="true" />
        </button>
        <button
          type="button"
          className="lb-next"
          aria-label="下一张"
          onClick={() => move(1)}
        >
          <span aria-hidden="true" />
        </button>
        {selected && (
          <figure className="lb-figure">
            <img
              key={selected.src}
              id="lbImg"
              src={safeHref(selected.src, true) ? selected.src : undefined}
              alt={selected.alt}
            />
            <figcaption id="lbCap" aria-live="polite">
              <span
                className="jx-photo-counter"
                aria-label={`照片 ${index! + 1}，共 ${visible.length} 张`}
              >
                {index! + 1} / {visible.length}
              </span>
              <span>
                {selected.tag} · {selected.caption}
              </span>
            </figcaption>
          </figure>
        )}
      </dialog>
    </>
  );
}
