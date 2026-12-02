# Installing the skin

1. If the workflow can't push, set Repo → Settings → Actions → General → Workflow permissions → **Read and write**.
2. Actions tab → "Refresh profile skin" → **Run workflow**. This pulls live data (incl. your real avatar) and commits fresh cards. After that it runs daily.

## Customising (`skin.config.json`)
- `theme`: `lime` (default), `mint` or `coral`
- `badge`: text of the pill top-right (set to `""` to hide)
- `subtitle`: the line under your name on the dashboard (defaults to the tagline up to the first ` · `)
- `tagline` (wraps to two lines if long), `location`, `website`
- `focus`: up to four pills under the tagline
- `highlights`: the four KPI tiles on the dashboard, each `{ "label", "value" }` or `{ "label", "source" }` with source `blogPosts`, `publicRepos` or `contributions` (counted live). Optional `icon` (box, nodes, pen, repo, bolt, trend, pulse, doc, spark) and `badge` (shown when there is no live change to show: live sources get a real ▲/▼ badge, e.g. posts in the last 30 days)
- `tabs`: the clickable nav row above the dashboard, each `{ "icon", "label", "url" }`; the first is lit (or set `"active": true` on one). `url` can be `#projects` to jump to the project cards
- `insight`: the lime Insights card; wrap one word or number in `{ }` to circle it, best at the very start (`"{5} live AI & data products…"`)
- `askTitle` / `askSubtitle`: the "Ask about my work" panel; its chips are the first two tools of each `stack` row and its field shows your email from `links`
- `blogRepo` / `blogPath`: where the blog lives; posts are counted (with their dates) from `<blogPath>/feed.xml`; the Writing donut counts topics from the `data-tag` attributes in `<blogPath>/index.html` (with no topics found it shows your repos' languages instead)
- `stack`: rows of `[group, [tools]]`, shown as chips on the dashboard and in the image's alt text
- `featured`: project cards, each `{ "repo", "title", "url", "tag", "description", "language" }` (`language` overrides the main language GitHub reports); cards link to `url` (or the repo)
- `intro` and `facts`: the About card; `links`: the contact cards under it, each `{ "icon", "label", "value", "url" }` (icons: mail, linkedin, globe, github, pin)

README.md is written by the generator from this file, so edit the config, not the README.

Local preview without a token: `node scripts/generate.mjs --data data/snapshot.json`

## Profile picture
The daily run embeds your GitHub avatar automatically. To use a different photo,
drop `avatar.jpg` (or .png) in the repo root — it takes priority.
