import { Link } from "@remix-run/react";

export default function NotFound() {
  return (
    <main id="main-content">
      <section className="error-hero">
        <div className="container">
          <div className="error-code">404</div>
          <h1 className="error-title">抱歉，您访问的页面不存在或已迁移</h1>
          <p className="error-desc">
            {" "}
            您所请求的链接可能已调整或失效。在近期的域名规范化与架构升级中，部分页面路径已完成重构。建议您通过以下入口继续浏览：{" "}
          </p>
          <div className="error-actions">
            <Link to="/" className="btn btn-primary">
              返回网站首页
            </Link>
            <Link to="/opc" className="btn btn-ghost">
              一人公司实践
            </Link>
          </div>
          <div className="error-nav-grid">
            <Link to="/events" className="error-nav-card">
              <strong>实战与见闻 ➔</strong>
              <span>本地 AI 落地纪实与技术沙龙</span>
            </Link>
            <Link to="/solutions" className="error-nav-card">
              <strong>落地方案 ➔</strong>
              <span>智能体架构与实操工作流</span>
            </Link>
            <Link to="/ecosystem" className="error-nav-card">
              <strong>生态体系 ➔</strong>
              <span>全省城市交流与项目协同脉络</span>
            </Link>
            <Link to="/about" className="error-nav-card">
              <strong>关于莫西 ➔</strong>
              <span>主理人实战历程与研发初心</span>
            </Link>
          </div>
        </div>
      </section>
    </main>
  );
}
