import React from "react";
import "./panel-loading.css";

// Only static shell text may appear before the route's auth and data settle.
// There is intentionally no cache, prefetch of private data or optimistic role.
export default function PanelLoading({
  title,
  description,
  withHeading = true,
}) {
  return (
    <div className="jx-panel-loading" data-panel-loading="">
      {withHeading && (
        <header className="jx-admin-heading">
          <div>
            <h1>{title}</h1>
            {description && <p>{description}</p>}
          </div>
        </header>
      )}
      <p role="status" aria-live="polite">
        正在加载{title}…
      </p>
      <div className="jx-panel-lines" aria-hidden="true">
        <i />
        <i />
        <i />
      </div>
    </div>
  );
}
