# Jiangxi AI Hub · 江西 AI 圈

<p align="left">
  <a href="README.md"><b>简体中文</b></a> | <a href="README_EN.md"><b>English</b></a>
</p>

A community for putting AI into practice in Jiangxi. Connect developers, entrepreneurs, creators and academic peers around genuine projects, shared learning and local collaboration.

## Community portal

Site domain: [jiangxiai.top](https://jiangxiai.top/). The new portal uses server-rendered Remix pages and a separate API, with editorial content managed by administrators in the database.

| Destination | Purpose |
| :--- | :--- |
| [Home](https://jiangxiai.top/) | Discover activities, local connections, project collaboration and resources |
| [Events and practice](https://jiangxiai.top/events) | Meetups, technical discussions, field notes and original sources |
| [Local ecosystem](https://jiangxiai.top/ecosystem) | Community nodes and collaboration across Jiangxi |
| [Projects and collaboration](https://jiangxiai.top/solutions) | Practical AI solutions and examples |
| [Learning resources](https://jiangxiai.top/aidaily) | AI information sources and practical references |
| [OPC practice](https://jiangxiai.top/opc) | One-person companies and entrepreneurial spaces |
| [Jiangxi builders](https://jiangxiai.top/talents) | Existing technology profiles, separate from member records |
| [About the community](https://jiangxiai.top/about) | Organization, team and historical sources |
| [Join the community](https://jiangxiai.top/login) | Sign in with d1v or an email code and complete onboarding |

## Member workspace

Signed-in users can open the member workspace (`/workspace`) from the account menu. Community sections are read-only; new members are approved upon completing validated onboarding, without changing existing review decisions. Approved members can propose activities or collaborations and see their own submission history. An administrator reviews each item before it becomes public. Members can also edit their completed membership profile and choose from locally rendered avatars. Personal profile pages are off by default and require explicit consent; users control the fields displayed. Contact details stay private unless separately selected. [Permissions and rollout instructions](docs/member-workspace-api.md).

## Architecture and local development

- `apps/web/`: Remix SSR, responsive UI, light/dark appearance, sign-in, onboarding and the admin workspace.
- `apps/api/`: Node API, authentication and roles, persisted member profiles, public editorial content and media management.
- `apps/api/content/`: Structured editorial seeds and the reviewable community upgrade. Runtime pages read the database rather than hard-coded static documents.
- `apps/web/public/`: Active styles and static site assets; the root `img/` directory and two favicon files are original media inventory.
- `api/index.mjs`: Node/Vercel entry point for approved d1v development deployments.

Use Node.js 24. Copy the root environment example to a local `.env`; ensure it points only to an isolated local SQLite database, without production credentials.

```sh
npm ci
cp .env.example .env
npm run seed:content
npm run dev
```

Open **http://127.0.0.1:3000**. Public pages work without configured sign-in providers; unavailable providers do not simulate successful logins. Incomplete membership onboarding resumes on the next sign-in, and contact information is not published in the public directory.

Production uses approved d1v PostgreSQL, Storage, identity and email services. Content import requires explicit preview and confirmation; do not run local initialization or replacement against production.

## Verification and documentation

```sh
npm run build
npm test
python3 tests/e2e/source-coverage.py
node tests/e2e/vercel-adapter.mjs
npx --no-install playwright install chromium
npm run test:e2e:browser
```

Tests use temporary local databases and synthetic authentication fixtures, not real email or production writes. The historical migration audit requires full Git history. Legacy `.html` bookmarks remain compatible through Remix redirects; the old static site files are no longer a deployment entry point.

- [Operations](docs/REMIX-OPERATIONS.md) · [d1v development deployment](docs/D1V-PREVIEW.md) · [Cloudflare Workers deployment](docs/CLOUDFLARE-DEPLOYMENT.md)
- [Page migration and source history](docs/PAGE-PARITY.md) · [Community content upgrade](docs/COMMUNITY-UPGRADE.md)
- [Authentication](docs/auth.md) · [Member profiles](docs/profile.md) · [Admin API](docs/admin-api.md)
- [Media migration](docs/d1v-storage-migration.md) · [Visual and interaction design](docs/UX-POLISH.md)

## License and copyright

See the unchanged [LICENSE](LICENSE) for frontend code licensing and the protection of original content and brand assets. Code licensing does not grant permission to reproduce or commercialize original articles, field research, portraits, photographs, QR codes or brand marks. Preserve attribution and comply with the original license terms.
