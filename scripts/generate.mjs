#!/usr/bin/env node
// GitHub profile skin generator — zero dependencies (Node 18+).
//   Live:     GITHUB_TOKEN=... node scripts/generate.mjs
//   Offline:  node scripts/generate.mjs --data data/snapshot.json
import { readFile, writeFile, mkdir, readdir, unlink } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "assets");
const cfg = JSON.parse(await readFile(join(ROOT, "skin.config.json"), "utf8"));
// featured: plain repo names, or { repo, title, url, tag, description }
const FEATURED = (cfg.featured ?? []).map((f) => (typeof f === "string" ? { repo: f } : f));

const THEMES = {
  lime:  { accent: "#c6f432", ramp: ["#c6f432", "#8fb52a", "#5c7520", "#5a5a5a", "#3f3f3f", "#2c2c2c"], grid: ["#161616", "#3a4519", "#62801f", "#97c02b", "#c6f432"] },
  mint:  { accent: "#7cf2c2", ramp: ["#7cf2c2", "#4fb58c", "#2f7d60", "#5a5a5a", "#3f3f3f", "#2c2c2c"], grid: ["#161616", "#1d4536", "#2f7d60", "#55c193", "#7cf2c2"] },
  coral: { accent: "#ff8a65", ramp: ["#ff8a65", "#c0654a", "#8a4632", "#5a5a5a", "#3f3f3f", "#2c2c2c"], grid: ["#161616", "#4a2a20", "#8a4632", "#d0684a", "#ff8a65"] },
};
const T = THEMES[cfg.theme] ?? THEMES.lime;
const GRID = T.grid;
const FONT = `Urbanist,'Plus Jakarta Sans',Inter,-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif`;

// ---------- data ----------
async function fetchLive() {
  const token = process.env.GITHUB_TOKEN;
  if (!token) throw new Error("GITHUB_TOKEN not set (or pass --data <file>)");
  const query = `query($login:String!){ user(login:$login){
    name login createdAt avatarUrl(size:200)
    followers{totalCount}
    repositories(ownerAffiliations:OWNER, privacy:PUBLIC, first:100, orderBy:{field:PUSHED_AT,direction:DESC}){
      totalCount
      nodes{ name description isFork stargazerCount url createdAt
        primaryLanguage{name color}
        languages(first:10, orderBy:{field:SIZE,direction:DESC}){ edges{ size node{name color} } } } }
    contributionsCollection{ contributionCalendar{ totalContributions
      weeks{ contributionDays{ date contributionCount } } } } } }`;
  const res = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: { Authorization: `bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ query, variables: { login: cfg.login } }),
  });
  const json = await res.json();
  if (json.errors) throw new Error(JSON.stringify(json.errors));
  const u = json.data.user;
  const repos = u.repositories.nodes;
  const own = repos.filter((r) => !r.isFork);
  // languageMode "repos": count each repo's primary language once; "bytes": GitHub's code-size totals
  const langs = {};
  if (cfg.languageMode === "bytes") {
    for (const r of own) for (const e of r.languages.edges) {
      langs[e.node.name] ??= { size: 0, color: e.node.color };
      langs[e.node.name].size += e.size;
    }
  } else {
    for (const r of own.slice(0, cfg.recentRepos || own.length)) if (r.primaryLanguage) {
      langs[r.primaryLanguage.name] ??= { size: 0, color: r.primaryLanguage.color };
      langs[r.primaryLanguage.name].size += 1;
    }
  }
  let avatar = null;
  try {
    const img = await fetch(u.avatarUrl);
    avatar = `data:${img.headers.get("content-type") || "image/png"};base64,${Buffer.from(await img.arrayBuffer()).toString("base64")}`;
  } catch {}
  // Blog posts: counted live from the blog's RSS feed (every post, with its date), so the number never goes stale
  // and topics from the blog's index page (each post card carries data-tag="…")
  let blogPosts = null, blogDates = [], blogLatest = null, blogTags = {};
  if (cfg.blogRepo) {
    const raw = (file) => fetch(`https://api.github.com/repos/${cfg.blogRepo}/contents/${cfg.blogPath || "blog"}/${file}`,
      { headers: { Authorization: `bearer ${token}`, Accept: "application/vnd.github.raw" } }).then((r) => (r.ok ? r.text() : null));
    const unescape = (t) => t.replace(/&#x27;|&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
    try {
      const xml = await raw("feed.xml");
      if (xml) {
        blogDates = [...xml.matchAll(/<pubDate>([^<]+)<\/pubDate>/g)].map((m) => new Date(m[1]).toISOString().slice(0, 10));
        blogPosts = (xml.match(/<item>/g) ?? []).length;
        const t = xml.match(/<item>\s*<title>([^<]+)<\/title>/);
        if (t) blogLatest = unescape(t[1]).trim();
      }
    } catch {}
    try {
      const html = await raw("index.html");
      for (const m of html?.matchAll(/data-tag="([^"]+)"/g) ?? []) { const k = unescape(m[1]); blogTags[k] = (blogTags[k] ?? 0) + 1; }
    } catch {}
  }
  return {
    blogPosts, blogDates, blogLatest, blogTags,
    name: u.name, login: u.login, createdAt: u.createdAt, avatar,
    followers: u.followers.totalCount,
    publicRepos: u.repositories.totalCount,
    stars: own.reduce((s, r) => s + r.stargazerCount, 0),
    languages: Object.entries(langs).map(([name, v]) => ({ name, weight: v.size, color: v.color })),
    repos: repos.map((r) => ({ name: r.name, description: r.description, stars: r.stargazerCount, fork: r.isFork, createdAt: r.createdAt,
      language: r.primaryLanguage?.name ?? null, color: r.primaryLanguage?.color ?? null })),
    days: u.contributionsCollection.contributionCalendar.weeks.flatMap((w) =>
      w.contributionDays.map((d) => ({ date: d.date, count: d.contributionCount }))),
  };
}

async function loadSnapshot(file) {
  const s = JSON.parse(await readFile(file, "utf8"));
  // expand sparse calendar {from,to,nonZero:{date:count}} into full days
  const days = [];
  for (let d = new Date(s.calendar.from + "T00:00:00Z"); d <= new Date(s.calendar.to + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + 1)) {
    const key = d.toISOString().slice(0, 10);
    days.push({ date: key, count: s.calendar.nonZero[key] ?? 0 });
  }
  return { ...s, days };
}

const argData = process.argv.indexOf("--data");
const D = argData > -1 ? await loadSnapshot(join(ROOT, process.argv[argData + 1])) : await fetchLive();
// a local avatar file (avatar.jpg / avatar.png in the repo root) wins over the GitHub avatar
for (const f of ["avatar.jpg", "avatar.jpeg", "avatar.png", "avatar.webp"]) {
  try { const b = await readFile(join(ROOT, f)); D.avatar = `data:image/${f.split(".")[1].replace("jpg", "jpeg")};base64,${b.toString("base64")}`; break; } catch {}
}

// ---------- derived stats ----------
const DAY = 86400000;
const lastDate = new Date(D.days.at(-1).date + "T00:00:00Z");
const daysAgo = (iso) => Math.round((lastDate - new Date(iso.slice(0, 10) + "T00:00:00Z")) / DAY);
const total = D.days.reduce((s, d) => s + d.count, 0);
const activeDays = D.days.filter((d) => d.count > 0).length;
let longest = 0, run = 0;
for (const d of D.days) { run = d.count ? run + 1 : 0; longest = Math.max(longest, run); }
let current = 0;
for (let i = D.days.length - 1; i >= 0; i--) {
  if (D.days[i].count) current++;
  else if (i === D.days.length - 1) continue; // today not counted yet
  else break;
}
const busiest = D.days.reduce((a, b) => (b.count > a.count ? b : a), D.days[0]);
const sumRange = (from, to) => D.days.filter((d) => { const a = daysAgo(d.date); return a >= from && a < to; }).reduce((s, d) => s + d.count, 0);
const last30 = sumRange(0, 30), prev30 = sumRange(30, 60);
const langTotal = D.languages.reduce((s, l) => s + l.weight, 0) || 1;
const langs = [...D.languages].sort((a, b) => b.weight - a.weight);
const topLangs = langs.slice(0, 5).map((l) => ({ ...l, pct: (l.weight / langTotal) * 100 }));
const otherPct = 100 - topLangs.reduce((s, l) => s + l.pct, 0);
if (otherPct > 0.5) topLangs.push({ name: "Other", pct: otherPct, weight: langTotal - topLangs.reduce((s, l) => s + l.weight, 0) });

// last 12 calendar months, oldest first
const months = [];
for (const d of D.days) {
  const k = d.date.slice(0, 7);
  if (months.at(-1)?.key !== k) months.push({ key: k, count: 0, days: [] });
  months.at(-1).count += d.count; months.at(-1).days.push(d);
}
const MONTHS = months.slice(-12);
const monthName = (key, len = "short") => new Date(key + "-01T00:00:00Z").toLocaleString("en", { month: len, timeZone: "UTC" });

// ---------- svg helpers ----------
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmt = (n) => n.toLocaleString("en-US");
const tw = (s, size) => [...String(s)].length * size * 0.58;
const fmtDate = (iso) => new Date(iso + "T00:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const clip = (s, max) => { s = String(s ?? ""); return s.length > max ? s.slice(0, max - 1).trimEnd() + "…" : s; };
function wrap(s, maxChars, lines) {
  const out = [""];
  for (const w of String(s ?? "").split(/\s+/)) {
    if ((out.at(-1) + " " + w).trim().length > maxChars) { if (out.length === lines) { out[lines - 1] = clip(out[lines - 1] + " " + w, maxChars); break; } out.push(w); }
    else out[out.length - 1] = (out.at(-1) + " " + w).trim();
  }
  return out;
}
const A = T.accent, INK = "#111111", BG = "#000000", PANEL = "#000000", INSET = "#0e0e0e", MUTED = "#8a8a8a", LINE = "#ffffff";

const STYLE = `<style>
  .t{font-family:${FONT}}
  /* default text colour only where the element sets none, so fill="…" on a text element is respected */
  text:not([fill]){fill:#f2f2f2}
  .t.mut{fill:${MUTED}}.t.ink{fill:${INK}}.t.acc{fill:${A}}
  .cap{font-size:9.5px;letter-spacing:1.3px;fill:#9c9c9c}
  .in{animation:in .6s cubic-bezier(.2,.7,.2,1) both}
  .up{transform-box:fill-box;transform-origin:bottom;animation:up .8s cubic-bezier(.2,.7,.2,1) both}
  .live{animation:live 2.4s ease-in-out infinite}
  @keyframes in{from{opacity:0}to{opacity:1}}
  @keyframes up{from{transform:scaleY(0)}to{transform:scaleY(1)}}
  @keyframes live{0%,100%{opacity:1}50%{opacity:.35}}
  @media (prefers-reduced-motion:reduce){*{animation:none!important}}
</style>`;
const svgOpen = (w, h) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" fill="none" role="img">`;
const hatchDef = (id, stroke = LINE, op = 0.07) =>
  `<pattern id="${id}" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="7" stroke="${stroke}" stroke-opacity="${op}" stroke-width="2"/></pattern>`;
const panel = (x, y, w, h, extra = "") => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="14" fill="${PANEL}" stroke="${LINE}" stroke-opacity=".11"${extra}/>`;
// a small card on its own: transparent corners so it sits on GitHub's background like the dashboard panels
// Rows under the dashboard are laid out as a grid of equal images with no whitespace between them,
// so they line up with the dashboard's edges exactly; the gutter lives inside each image.
const GUTTER = 8;
const slot = (n, i) => {
  const imgW = W / n, w = (W - (n - 1) * GUTTER) / n;
  return { imgW, w, x: i * (w + GUTTER) - i * imgW };
};
function card(w, h, body, id, sl = { imgW: w, x: 0 }) {
  return `${svgOpen(sl.imgW, h)}<g transform="translate(${sl.x} 0)">
<defs><clipPath id="${id}c"><rect x=".5" y=".5" width="${w - 1}" height="${h - 1}" rx="16"/></clipPath></defs>
${STYLE}
<g clip-path="url(#${id}c)"><rect width="${w}" height="${h}" fill="${PANEL}"/>${body}</g>
<rect x=".5" y=".5" width="${w - 1}" height="${h - 1}" rx="16" stroke="${LINE}" stroke-opacity=".11"/>
</g></svg>`;
}
const arrowBtn = (cx, cy, r = 11) => `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${A}"/>
  <path d="M${cx - r * 0.3} ${cy + r * 0.3}L${cx + r * 0.3} ${cy - r * 0.3}M${cx - r * 0.2} ${cy - r * 0.3}H${cx + r * 0.3}V${cy + r * 0.2}" stroke="${INK}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>`;
// delta / note badge: tone "up" (lime ▲), "down" (red ▼) or "note" (lime tint, no arrow)
function badge(x, y, text, tone = "note", size = 9.5) {
  const arrow = tone === "up" ? "▲ " : tone === "down" ? "▼ " : "";
  const label = arrow + text, w = tw(label, size) + 14, h = size + 9;
  const fg = tone === "down" ? "#ff6b6b" : A;
  return { w, svg: `<g transform="translate(${x} ${y})"><rect width="${w}" height="${h}" rx="5" fill="${fg}" fill-opacity=".14"/>
    <text class="t" x="${w / 2}" y="${h / 2 + size * 0.36}" font-size="${size}" text-anchor="middle" fill="${fg}">${esc(label)}</text></g>` };
}
const pct = (a, b) => (b ? Math.round(((a - b) / b) * 100) : null);
// change vs the previous period: a percentage when the base is big enough to mean something, else the raw difference
const delta = (a, b, suffix = "") => (b >= 10 ? [`${Math.abs(pct(a, b))}%${suffix}`, a >= b ? "up" : "down"] : a === b ? null : [`${Math.abs(a - b)}${suffix}`, a >= b ? "up" : "down"]);

const ICONS = {
  github: '<path d="M6 1a5 5 0 0 0-1.6 9.75c.25.05.34-.11.34-.24v-.85c-1.39.3-1.68-.6-1.68-.6-.23-.58-.56-.73-.56-.73-.45-.31.04-.3.04-.3.5.03.77.52.77.52.45.77 1.18.55 1.46.42.05-.33.18-.55.32-.67-1.11-.13-2.28-.56-2.28-2.47 0-.55.2-1 .52-1.35-.05-.13-.23-.64.05-1.33 0 0 .42-.13 1.38.52a4.7 4.7 0 0 1 2.5 0c.96-.65 1.38-.52 1.38-.52.28.69.1 1.2.05 1.33.32.35.52.8.52 1.35 0 1.92-1.17 2.34-2.29 2.46.18.16.34.46.34.92v1.37c0 .13.09.3.35.24A5 5 0 0 0 6 1Z" fill="currentColor"/>',
  pin: '<path d="M6 11s3.6-3.3 3.6-6.1A3.6 3.6 0 0 0 2.4 4.9C2.4 7.7 6 11 6 11Z" stroke="currentColor" stroke-width="1.1"/><circle cx="6" cy="4.9" r="1.3" stroke="currentColor" stroke-width="1.1"/>',
  globe: '<circle cx="6" cy="6" r="4.6" stroke="currentColor" stroke-width="1.1"/><path d="M1.4 6h9.2M6 1.4c1.4 1.3 2 2.9 2 4.6s-.6 3.3-2 4.6M6 1.4C4.6 2.7 4 4.3 4 6s.6 3.3 2 4.6" stroke="currentColor" stroke-width="1.1"/>',
  linkedin: '<rect x="1" y="1" width="10" height="10" rx="2" fill="currentColor"/><path d="M3.4 5.1v3.6M3.4 3.4v.1M5.4 8.7V5.1m0 1.6c0-.9.6-1.7 1.5-1.7s1.3.6 1.3 1.6v2.1" stroke="#262626" stroke-width="1.15" stroke-linecap="round"/>',
  mail: '<rect x="1.2" y="2.4" width="9.6" height="7.2" rx="1.6" stroke="currentColor" stroke-width="1.1"/><path d="m1.8 3.4 4.2 3.1 4.2-3.1" stroke="currentColor" stroke-width="1.1" stroke-linejoin="round"/>',
  // KPI and sidebar glyphs (12×12, stroked)
  box: '<path d="M6 1.2 10.6 3.6v4.8L6 10.8 1.4 8.4V3.6L6 1.2Z M1.6 3.7 6 6l4.4-2.3M6 6v4.7" stroke="currentColor" stroke-width="1.1" stroke-linejoin="round"/>',
  nodes: '<circle cx="2.6" cy="9.4" r="1.4" stroke="currentColor" stroke-width="1.1"/><circle cx="9.4" cy="2.6" r="1.4" stroke="currentColor" stroke-width="1.1"/><circle cx="9.4" cy="9.4" r="1.4" stroke="currentColor" stroke-width="1.1"/><path d="M3.6 8.4 8.4 3.6M4 9.4h4" stroke="currentColor" stroke-width="1.1"/>',
  pen: '<path d="M2 10h2.2l5.6-5.6-2.2-2.2L2 7.8V10ZM6.6 3.2l2.2 2.2" stroke="currentColor" stroke-width="1.1" stroke-linejoin="round"/>',
  repo: '<path d="M2.4 9.6V2.4c0-.6.5-1.1 1.1-1.1h6.1v7.4H3.5c-.6 0-1.1.4-1.1.9Zm0 0c0 .6.5 1.1 1.1 1.1h6.1" stroke="currentColor" stroke-width="1.1" stroke-linejoin="round"/>',
  bolt: '<path d="M6.8 1 2.6 6.8h3.2L5.2 11l4.2-5.8H6.2L6.8 1Z" stroke="currentColor" stroke-width="1.1" stroke-linejoin="round"/>',
  grid: '<rect x="1.3" y="1.3" width="4" height="4" rx="1" stroke="currentColor" stroke-width="1.1"/><rect x="6.7" y="1.3" width="4" height="4" rx="1" stroke="currentColor" stroke-width="1.1"/><rect x="1.3" y="6.7" width="4" height="4" rx="1" stroke="currentColor" stroke-width="1.1"/><rect x="6.7" y="6.7" width="4" height="4" rx="1" stroke="currentColor" stroke-width="1.1"/>',
  trend: '<path d="M1.2 9 4.6 5.6l2.2 2.2 4-4M7.8 3.8h3v3" stroke="currentColor" stroke-width="1.1" stroke-linecap="round" stroke-linejoin="round"/>',
  pulse: '<path d="M1 6h2.4l1.4-3.4 2.4 6.8L8.6 6H11" stroke="currentColor" stroke-width="1.1" stroke-linecap="round" stroke-linejoin="round"/>',
  doc: '<path d="M3 1.2h4l2.4 2.4v7.2H3V1.2Zm4 0v2.4h2.4M4.6 6.4h3M4.6 8.4h3" stroke="currentColor" stroke-width="1.1" stroke-linejoin="round"/>',
  spark: '<path d="M6 1.2c.4 2.6 1.4 3.7 4 4.8-2.6 1-3.6 2.2-4 4.8-.4-2.6-1.4-3.7-4-4.8 2.6-1.1 3.6-2.2 4-4.8Z" stroke="currentColor" stroke-width="1.1" stroke-linejoin="round"/>',
  sliders: '<path d="M1.5 3.5h9M1.5 8.5h9" stroke="currentColor" stroke-width="1.1" stroke-linecap="round"/><circle cx="4" cy="3.5" r="1.4" fill="#1a1a1a" stroke="currentColor" stroke-width="1.1"/><circle cx="8" cy="8.5" r="1.4" fill="#1a1a1a" stroke="currentColor" stroke-width="1.1"/>',
  send: '<path d="M10.8 1.2 1.2 5.2l4 1.6 1.6 4 4-9.6ZM5.2 6.8l2.6-2.6" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/>',
};
const icon = (name, x, y, color, scale = 1) => `<g transform="translate(${x} ${y}) scale(${scale})" color="${color}" fill="none">${ICONS[name] ?? ""}</g>`;

// ---------- the dashboard ----------
// One image with transparent gutters between panels, so the layout lines up exactly on GitHub.
const W = 880, X0 = 16, X1 = W - 16, CW = X1 - X0;

// The nav: one small image per tab, each its own link (an image can only link to one place on GitHub).
// The first tab, or the one marked "active", is lit.
const TAB_H = 44;
const TABS = cfg.tabs ?? [];
function tabCard(t, i) {
  const on = t.active ?? i === 0;
  const sl = slot(TABS.length, i), TAB_W = sl.w;
  const label = clip(t.label, 13), lw = tw(label, 11.5) * 0.9, iw = 16, gx = (TAB_W - iw - 8 - lw) / 2;
  return `${svgOpen(sl.imgW, TAB_H)}
${STYLE}<g transform="translate(${sl.x} 0)">
<rect x=".5" y=".5" width="${TAB_W - 1}" height="${TAB_H - 1}" rx="12" fill="${on ? A : PANEL}" stroke="${on ? A : LINE}" stroke-opacity="${on ? 1 : 0.11}"/>
${icon(t.icon, gx, (TAB_H - iw) / 2, on ? INK : "#9a9a9a", iw / 12).replace('stroke="#262626"', `stroke="${on ? A : PANEL}"`)}
<text class="t" x="${gx + iw + 8}" y="${TAB_H / 2 + 4.2}" font-size="11.5" fill="${on ? INK : "#cfcfcf"}">${esc(label)}</text>
</g></svg>`;
}

function header() {
  const avatar = D.avatar
    ? `<clipPath id="dav"><rect x="${X0}" y="20" width="44" height="44" rx="12"/></clipPath><image href="${D.avatar}" x="${X0}" y="20" width="44" height="44" clip-path="url(#dav)" preserveAspectRatio="xMidYMid slice"/>`
    : `<rect x="${X0}" y="20" width="44" height="44" rx="12" fill="${A}"/><text class="t ink" x="${X0 + 22}" y="48" font-size="15" text-anchor="middle">${esc((cfg.displayName || D.name).split(/\s+/).map((p) => p[0]).slice(0, 2).join(""))}</text>`;
  const subtitle = cfg.subtitle ?? cfg.tagline.split(" · ")[0];
  // right side, laid out from the right edge: open-to-work pill, location, website "search" box
  let x = X1, out = "";
  if (cfg.badge) {
    const w = tw(cfg.badge, 10.5) * 1.12 + cfg.badge.length * 0.6 + 42; x -= w;
    out += `<g transform="translate(${x} 27)"><rect width="${w}" height="30" rx="9" fill="${A}"/>
      <circle cx="15" cy="15" r="7.5" fill="${INK}"/><path d="M11.8 15.2l2.2 2 3.8-4.2" stroke="${A}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
      <text class="t ink" x="28" y="19" font-size="10.5" letter-spacing=".6">${esc(cfg.badge)}</text></g>`;
    x -= 8;
  }
  if (cfg.location) {
    const w = tw(cfg.location, 11) + 38; x -= w;
    out += `<g transform="translate(${x} 27)"><rect width="${w}" height="30" rx="9" fill="${INSET}" stroke="${LINE}" stroke-opacity=".08"/>
      ${icon("pin", 12, 9, "#cfcfcf")}<text class="t" x="30" y="19" font-size="11" fill="#e6e6e6">${esc(cfg.location)}</text></g>`;
    x -= 8;
  }
  if (cfg.website) {
    const w = Math.max(170, tw(cfg.website, 11) + 66); x -= w;
    out += `<g transform="translate(${x} 27)"><rect width="${w}" height="30" rx="9" fill="${INSET}" stroke="${LINE}" stroke-opacity=".08"/>
      ${icon("globe", 12, 9, "#9a9a9a")}<text class="t mut" x="30" y="19" font-size="11">${esc(cfg.website)}</text>
      <rect x="${w - 26}" y="7" width="16" height="16" rx="4" stroke="${LINE}" stroke-opacity=".18"/><text class="t mut" x="${w - 18}" y="19" font-size="10" text-anchor="middle">/</text></g>`;
  }
  return `${avatar}
  <text class="t" x="${X0 + 58}" y="40" font-size="20" letter-spacing="-.3">${esc(cfg.displayName || D.name)}</text>
  <text class="t mut" x="${X0 + 58}" y="58" font-size="11.5">${esc(clip(subtitle, Math.floor((x - X0 - 70) / 6.6)))}</text>
  ${out}`;
}

function kpis(y, h) {
  const live = { blogPosts: D.blogPosts, publicRepos: D.publicRepos, contributions: total };
  // live badges where the data allows a real comparison; config badges otherwise
  const liveBadge = {
    contributions: () => delta(last30, prev30, " · 30d"),
    blogPosts: () => { const n = (D.blogDates ?? []).filter((d) => daysAgo(d) < 30).length; return n ? [`${n} in 30d`, "up"] : null; },
    publicRepos: () => { const n = (D.repos ?? []).filter((r) => r.createdAt && daysAgo(r.createdAt) < 365).length; return n ? [`${n} this year`, "up"] : null; },
  };
  const stats = (cfg.highlights ?? []).map((hl) => ({
    ...hl,
    value: hl.source ? (live[hl.source] == null ? null : fmt(live[hl.source])) : hl.value,
    b: (hl.source && liveBadge[hl.source]?.()) || (hl.badge ? [hl.badge, "note"] : null),
  })).filter((s) => s.value != null).slice(0, 4);
  const gap = 12, w = (CW - gap * (stats.length - 1)) / stats.length;
  return stats.map((s, i) => {
    const x = X0 + i * (w + gap), vw = tw(s.value, 28) * 0.92;
    const b = s.b ? badge(x + 16 + vw + 10, y + h - 40, s.b[0], s.b[1]) : null;
    return `<g class="in" style="animation-delay:${(i * 0.06).toFixed(2)}s">${panel(x, y, w, h)}
      ${icon(s.icon ?? "box", x + 16, y + 21, "#9c9c9c")}
      <text class="t cap" x="${x + 34}" y="${y + 30.5}">${esc(s.label.toUpperCase())}</text>
      ${arrowBtn(x + w - 24, y + 27)}
      <text class="t" x="${x + 16}" y="${y + h - 22}" font-size="28" letter-spacing="-.6">${esc(s.value)}</text>
      ${b ? b.svg : ""}</g>`;
  }).join("");
}

function ledger(x, y, w, h) {
  const pctActive = Math.round((activeDays / D.days.length) * 100);
  const rows = [
    ["Current streak", `${current} day${current === 1 ? "" : "s"}`, current ? "live" : "rest"],
    ["Longest streak", `${longest} days`, "best"],
    ["Active days", fmt(activeDays), `${pctActive}%`],
    ["Busiest day", fmtDate(busiest.date), `${busiest.count}`],
  ];
  const rh = 44, rg = 6, top = y + 44;
  return `${panel(x, y, w, h)}
  <text class="t" x="${x + 16}" y="${y + 28}" font-size="13">Signal ledger</text>
  <g transform="translate(${x + w - 38} ${y + 13})"><rect width="22" height="22" rx="6" fill="${INSET}" stroke="${LINE}" stroke-opacity=".08"/><path d="M11 6.5v9M6.5 11h9" stroke="#cfcfcf" stroke-width="1.4" stroke-linecap="round"/></g>
  ${rows.map(([l, v, n], i) => {
    const ry = top + i * (rh + rg), b = badge(0, 0, n, "note", 9);
    return `<g class="in" style="animation-delay:${(0.1 + i * 0.06).toFixed(2)}s"><rect x="${x + 10}" y="${ry}" width="${w - 20}" height="${rh}" rx="9" fill="${INSET}"/>
      <rect x="${x + 20}" y="${ry + 11}" width="6" height="6" rx="1.5" fill="${A}"${i === 0 && current ? ' class="live"' : ""}/>
      <text class="t" x="${x + 32}" y="${ry + 17.5}" font-size="10" fill="#cfcfcf">${esc(l)}</text>
      <text class="t" x="${x + 20}" y="${ry + 35}" font-size="13.5">${esc(v)}</text>
      <g transform="translate(${x + w - 20 - b.w - 8} ${ry + 22})">${b.svg}</g></g>`;
  }).join("")}`;
}

function monthChart(x, y, w, h) {
  const mx = Math.max(1, ...MONTHS.map((m) => m.count));
  const peak = MONTHS.reduce((a, b, i) => (b.count >= MONTHS[a].count ? i : a), 0);
  // nice axis top: round the peak up to a multiple of 4 × (1, 2, 5, 10…)
  const nice = [1, 2, 5, 10, 20, 25, 50, 100, 250, 500, 1000].find((s) => s * 4 >= mx) ?? Math.ceil(mx / 4);
  const top = nice * 4;
  const cx0 = x + 44, cx1 = x + w - 14, cy0 = y + 86, cy1 = y + h - 34;
  const step = (cx1 - cx0) / MONTHS.length, bw = Math.min(24, step * 0.64);
  const yOf = (v) => cy1 - (v / top) * (cy1 - cy0);
  const ticks = [0, 1, 2, 3, 4].map((i) => `<text class="t mut" x="${x + 16}" y="${yOf(nice * i) + 3}" font-size="9">${fmt(nice * i)}</text>`).join("");
  const bars = MONTHS.map((m, i) => {
    const bx = cx0 + i * step + (step - bw) / 2, by = Math.min(yOf(m.count), cy1 - 10), bh = cy1 - by, hot = i === peak;
    const label = `<text class="t${hot ? "" : " mut"}" x="${bx + bw / 2}" y="${cy1 + 18}" font-size="9.5" text-anchor="middle">${monthName(m.key)}</text>`;
    if (hot) {
      const tip = badge(0, 0, String(m.count), "note", 9.5);
      return `<g class="up" style="animation-delay:${(i * 0.04).toFixed(2)}s"><rect x="${bx}" y="${by}" width="${bw}" height="${bh}" rx="7" fill="${A}"><title>${monthName(m.key, "long")}: ${m.count}</title></rect></g>
        <g class="in" style="animation-delay:.6s" transform="translate(${bx + bw / 2 - tip.w / 2 - 4} ${by - 27})"><rect width="${tip.w + 8}" height="20" rx="6" fill="${PANEL}" stroke="${A}" stroke-opacity=".6"/>
          <text class="t acc" x="${tip.w / 2 + 4}" y="13.6" font-size="9.5" text-anchor="middle">▲ ${m.count}</text></g>${label}`;
    }
    return `<g class="up" style="animation-delay:${(i * 0.04).toFixed(2)}s"><rect x="${bx}" y="${by}" width="${bw}" height="${bh}" rx="7" fill="#141414"/><rect x="${bx}" y="${by}" width="${bw}" height="${bh}" rx="7" fill="url(#bh)"/>
      ${m.count ? `<rect x="${bx + bw * 0.25}" y="${by + 5}" width="${bw * 0.5}" height="3" rx="1.5" fill="${A}"/>` : ""}<title>${monthName(m.key, "long")}: ${m.count}</title></g>${label}`;
  }).join("");
  const sum = MONTHS.reduce((s, m) => s + m.count, 0);
  const dl = delta(last30, prev30, " · 30d"), b = dl ? badge(0, 0, dl[0], dl[1]) : null;
  const range = w < 360 ? "12 mo" : "Last 12 months", rw = tw(range, 10) + 22;
  return `${panel(x, y, w, h)}
  <rect x="${x + 12}" y="${y + 12}" width="${w - 24}" height="46" rx="10" fill="${INSET}" stroke="${LINE}" stroke-opacity=".04"/>
  <text class="t" x="${x + 26}" y="${y + 42}" font-size="20" letter-spacing="-.3">${fmt(sum)}</text>
  <text class="t mut" x="${x + 30 + tw(fmt(sum), 20) * 0.95}" y="${y + 41}" font-size="10.5">contributions</text>
  ${b ? `<g transform="translate(${x + 40 + tw(fmt(sum), 20) * 0.95 + tw("contributions", 10.5)} ${y + 27})">${b.svg}</g>` : ""}
  <g transform="translate(${x + w - 24 - rw} ${y + 22})"><rect width="${rw}" height="26" rx="8" fill="${A}"/><text class="t ink" x="${rw / 2}" y="16.8" font-size="10" text-anchor="middle">${range}</text></g>
  ${[1, 2, 3, 4].map((i) => `<line x1="${cx0 - 6}" y1="${yOf(nice * i)}" x2="${cx1}" y2="${yOf(nice * i)}" stroke="${LINE}" stroke-opacity=".04" stroke-dasharray="2 4"/>`).join("")}
  ${ticks}${bars}`;
}

// Donut panel. Default: blog posts by topic (live from the blog's index page);
// falls back to languages of my public repos when there are no topics to count.
function donutSpec() {
  const tags = Object.entries(D.blogTags ?? {}).sort((a, b) => b[1] - a[1]);
  if (tags.length) {
    const n = tags.reduce((s, [, v]) => s + v, 0);
    const items = tags.slice(0, 5).map(([name, value]) => ({ name, value }));
    const rest = n - items.reduce((s, i) => s + i.value, 0);
    if (rest) items.push({ name: "Other", value: rest });
    const lead = items[0];
    return {
      title: "Writing", unit: `${n} posts`, items, total: n, center: fmt(n), centerLabel: "posts", tipValue: String(lead.value),
      note: `${lead.name} leads with ${lead.value} of ${n} posts.${D.blogLatest ? ` Latest: ${D.blogLatest}` : ""}`,
    };
  }
  const items = topLangs.map((l) => ({ name: l.name, value: l.weight }));
  const n = items.reduce((s, i) => s + i.value, 0) || 1, lead = items[0] ?? { name: "—", value: 0 }, second = items[1];
  return {
    title: "Languages", unit: cfg.languageMode === "bytes" ? "by code" : `${n} repos`, items, total: n,
    center: String(items.length), centerLabel: "languages", tipValue: `${Math.round((lead.value / n) * 100)}%`,
    note: cfg.languageMode === "bytes"
      ? `${lead.name} is ${Math.round((lead.value / n) * 100)}% of the code in my public repos${second ? `, then ${second.name}` : ""}.`
      : `${lead.name} leads ${lead.value} of my ${n} most recent repos${second ? `; ${second.name} follows with ${second.value}` : ""}.`,
  };
}

function donut(x, y, w, h) {
  const S = donutSpec();
  const cx = x + 60, cy = y + 112, r = 36, sw = 13, C = 2 * Math.PI * r, gapLen = S.items.length > 1 ? 3 : 0;
  let acc = 0;
  const segs = S.items.map((it, i) => {
    const len = (it.value / S.total) * C, d = Math.max(0.5, len - gapLen);
    const seg = `<circle class="in" style="animation-delay:${(0.1 + i * 0.08).toFixed(2)}s" cx="${cx}" cy="${cy}" r="${r}" stroke="${T.ramp[i] ?? "#2c2c2c"}" stroke-width="${sw}"
      stroke-dasharray="${d.toFixed(2)} ${(C - d).toFixed(2)}" stroke-dashoffset="${(-acc).toFixed(2)}" transform="rotate(-90 ${cx} ${cy})"><title>${esc(it.name)}: ${it.value}</title></circle>`;
    acc += len; return seg;
  }).join("");
  const lead = S.items[0] ?? { name: "—" };
  const tip = `● ${lead.name} ${S.tipValue}`, tipW = tw(tip, 9.5) + 16;
  const legend = S.items.map((it, i) => `<circle cx="${x + 120}" cy="${y + 72 + i * 17}" r="3.2" fill="${T.ramp[i] ?? "#2c2c2c"}"/>
    <text class="t" x="${x + 129}" y="${y + 75.5 + i * 17}" font-size="9.5" fill="#cfcfcf">${esc(clip(it.name, 11))}<title>${esc(it.name)}: ${it.value}</title></text>`).join("");
  const noteLines = wrap(S.note, 33, 3);
  const uw = tw(S.unit, 9.5) + 18;
  return `${panel(x, y, w, h)}
  <text class="t" x="${x + 16}" y="${y + 28}" font-size="13">${esc(S.title)}</text>
  <g transform="translate(${x + w - 16 - uw} ${y + 13})"><rect width="${uw}" height="22" rx="7" fill="${A}"/><text class="t ink" x="${uw / 2}" y="14.6" font-size="9.5" text-anchor="middle">${esc(S.unit)}</text></g>
  <rect x="${x + 12}" y="${y + 46}" width="${w - 24}" height="${h - 120}" rx="10" fill="${INSET}" fill-opacity=".6"/>
  <circle cx="${cx}" cy="${cy}" r="${r}" stroke="#262626" stroke-width="${sw}"/>${segs}
  <g transform="translate(${cx - tipW / 2} ${y + 56})"><rect width="${tipW}" height="18" rx="6" fill="${A}"/><text class="t ink" x="${tipW / 2}" y="12.4" font-size="9.5" text-anchor="middle">${esc(tip)}</text></g>
  <text class="t" x="${cx}" y="${cy + 2}" font-size="13" text-anchor="middle">${esc(S.center)}</text>
  <text class="t mut" x="${cx}" y="${cy + 14}" font-size="8" text-anchor="middle">${esc(S.centerLabel)}</text>
  ${legend}
  <rect x="${x + 12}" y="${y + h - 66}" width="${w - 24}" height="54" rx="10" fill="${INSET}" stroke="${LINE}" stroke-opacity=".05"/>
  ${noteLines.map((l, i) => `<text class="t" x="${x + 22}" y="${y + h - 46 + i * 13}" font-size="9.5" fill="#bdbdbd">${esc(l)}</text>`).join("")}`;
}

function insight(x, y, w, h) {
  // cfg.insight: text with one {highlighted} token drawn inside an outlined pill
  const raw = cfg.insight ?? `Shipping {${cfg.highlights?.[0]?.value ?? FEATURED.length}} live products, from raw data to the apps on top.`;
  const token = (raw.match(/\{([^}]+)\}/) ?? [])[1];
  const plain = raw.replace(/[{}]/g, "");
  const size = 15.5, lines = wrap(plain, 25, 4), lh = 22, ty = y + 76;
  // the token gets room on both sides (tspan dx), so the pill never touches the words around it;
  // it is placed best at the start of the text, where no width has to be estimated before it
  const PAD = 9;
  let pill = "", tokenLine = -1;
  if (token) tokenLine = lines.findIndex((l) => l.includes(token));
  if (tokenLine > -1) {
    const before = lines[tokenLine].slice(0, lines[tokenLine].indexOf(token));
    const px = x + 16 + (before ? tw(before, size) * 0.92 : 0) + PAD - 7, pw = tw(token, size) * 0.95 + 14;
    pill = `<rect x="${px}" y="${ty + tokenLine * lh - 16.5}" width="${pw}" height="23" rx="11.5" stroke="${INK}" stroke-width="1.5"/>`;
  }
  const line = (l, i) => {
    if (i !== tokenLine) return esc(l);
    const at = l.indexOf(token);
    return `${esc(l.slice(0, at))}<tspan dx="${PAD}">${esc(token)}</tspan><tspan dx="${PAD}">${esc(l.slice(at + token.length))}</tspan>`;
  };
  // pips: the last 10 weeks, filled when the week had any contributions
  const weeks = []; for (let i = 0; i < 10; i++) weeks.unshift(sumRange(i * 7, i * 7 + 7) > 0);
  return `<defs>    <clipPath id="ic"><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="14"/></clipPath></defs>
  <g clip-path="url(#ic)"><rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${A}"/>
    <path d="M${x + w - 38} ${y + 26}c1.2 7.4 4 10.4 11.4 12-7.4 1.4-10.2 4.6-11.4 12-1.2-7.4-4-10.6-11.4-12 7.4-1.6 10.2-4.6 11.4-12Z" fill="${INK}" fill-opacity=".75"/>
    <path d="M${x + w - 62} ${y + 14}c.5 3 1.6 4.2 4.6 4.8-3 .6-4.1 1.8-4.6 4.8-.5-3-1.6-4.2-4.6-4.8 3-.6 4.1-1.8 4.6-4.8Z" fill="${INK}" fill-opacity=".45"/></g>
  <g transform="translate(${x + 16} ${y + 16})"><rect width="76" height="22" rx="11" fill="${INK}"/>${icon("bolt", 9, 5, A)}<text class="t" x="26" y="15" font-size="10" fill="${A}">Insights</text></g>
  ${pill}
  ${lines.map((l, i) => `<text class="t ink" x="${x + 16}" y="${ty + i * lh}" font-size="${size}" letter-spacing="-.2">${line(l, i)}</text>`).join("")}
  ${weeks.map((on, i) => `<rect x="${x + 16 + i * 17}" y="${y + h - 24}" width="13" height="7" rx="2" fill="${INK}" fill-opacity="${on ? 0.9 : 0.18}"><title>${on ? "active week" : "quiet week"}</title></rect>`).join("")}`;
}

function weekdayHeat(x, y, w, h) {
  const DOW = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  const grid = MONTHS.map((m) => { const r = Array(7).fill(0); for (const d of m.days) r[(new Date(d.date + "T00:00:00Z").getUTCDay() + 6) % 7] += d.count; return r; });
  const flat = grid.flat(), nz = flat.filter(Boolean).sort((a, b) => a - b);
  const q = (p) => nz[Math.min(nz.length - 1, Math.floor(p * nz.length))] ?? 1;
  const [q1, q2, q3] = [q(0.25), q(0.5), q(0.75)];
  const lvl = (c) => (c === 0 ? 0 : c > q3 ? 4 : c > q2 ? 3 : c > q1 ? 2 : 1);
  const max = Math.max(...flat), gx = x + 44, gy = y + 52, cwid = (w - 58) / MONTHS.length, cell = cwid - 3, rstep = Math.min(22, (h - 52 - 54) / 7), ch = rstep - 3;
  let hot = "";
  const cells = grid.map((col, mi) => col.map((c, di) => {
    const cx = gx + mi * cwid, cy = gy + di * rstep;
    if (c === max && max > 0 && !hot) hot = `<rect x="${cx - 1.5}" y="${cy - 1.5}" width="${cell + 3}" height="${ch + 3}" rx="4" stroke="#f2f2f2" stroke-width="1.2"/>`;
    return `<rect x="${cx}" y="${cy}" width="${cell}" height="${ch}" rx="3" fill="${GRID[lvl(c)]}"><title>${DOW[di]}s in ${monthName(MONTHS[mi].key)}: ${c}</title></rect>`;
  }).join("")).join("");
  const byDow = DOW.map((_, di) => grid.reduce((s, col) => s + col[di], 0));
  const sum = byDow.reduce((a, b) => a + b, 0) || 1;
  const topDow = byDow.indexOf(Math.max(...byDow));
  const weekdayShare = Math.round((byDow.slice(0, 5).reduce((a, b) => a + b, 0) / sum) * 100);
  const best = MONTHS.reduce((a, b) => (b.count > a.count ? b : a), MONTHS[0]);
  const foot = [["Busiest weekday", DOW[topDow]], ["Weekday share", `${weekdayShare}%`], ["Best month", `${monthName(best.key)} · ${best.count}`]];
  const fw = (w - 24) / 3;
  return `${panel(x, y, w, h)}
  <text class="t" x="${x + 16}" y="${y + 28}" font-size="13">By weekday &amp; month</text>
  <text class="t mut" x="${x + w - 98}" y="${y + 27}" font-size="9" text-anchor="end">Low</text>
  ${GRID.slice(1).map((c, i) => `<rect x="${x + w - 92 + i * 13}" y="${y + 19}" width="10" height="10" rx="2.5" fill="${c}"/>`).join("")}
  <text class="t mut" x="${x + w - 38}" y="${y + 27}" font-size="9">High</text>
  ${[0, 3, 6, 9].filter((i) => i < MONTHS.length).map((i) => `<text class="t mut" x="${gx + i * cwid}" y="${gy - 6}" font-size="9">${monthName(MONTHS[i].key)}</text>`).join("")}
  ${DOW.map((d, i) => `<text class="t${i === topDow ? "" : " mut"}" x="${x + 16}" y="${gy + i * rstep + ch / 2 + 3.2}" font-size="9">${d}</text>`).join("")}
  <g class="in">${cells}</g>${hot}
  <rect x="${x + 12}" y="${y + h - 44}" width="${w - 24}" height="34" rx="9" fill="${INSET}"/>
  ${foot.map(([l, v], i) => `<text class="t mut" x="${x + 22 + i * fw}" y="${y + h - 30}" font-size="8.5">${l}</text><text class="t" x="${x + 22 + i * fw}" y="${y + h - 16}" font-size="11">${esc(v)}</text>`).join("")}`;
}

function ask(x, y, w, h) {
  const email = (cfg.links ?? []).find((l) => l.icon === "mail")?.value ?? "";
  const chips = (cfg.stack ?? []).flatMap(([, items]) => items.slice(0, 2));
  let cx = x + 12, cy = y + 72, out = "";
  for (const c of chips) {
    const cw = tw(c, 9.5) + 18;
    if (cx + cw > x + w - 12) { cx = x + 12; cy += 26; }
    if (cy > y + h - 72) break;
    out += `<g transform="translate(${cx} ${cy})"><rect width="${cw}" height="20" rx="10" stroke="${LINE}" stroke-opacity=".14"/><text class="t" x="${cw / 2}" y="13.6" font-size="9.5" fill="#cfcfcf" text-anchor="middle">${esc(c)}</text></g>`;
    cx += cw + 6;
  }
  return `${panel(x, y, w, h)}
  <text class="t" x="${x + 16}" y="${y + 28}" font-size="13">${esc(cfg.askTitle ?? "Ask about my work")}</text>
  <text class="t mut" x="${x + 16}" y="${y + 45}" font-size="10">${esc(clip(cfg.askSubtitle ?? "Models, pipelines and the apps on top.", 40))}</text>
  ${out}
  <rect x="${x + 12}" y="${y + h - 46}" width="${w - 62}" height="34" rx="9" fill="${INSET}" stroke="${LINE}" stroke-opacity=".1"/>
  <text class="t mut" x="${x + 24}" y="${y + h - 25}" font-size="10.5">${esc(clip(email, 26))}</text>
  <rect x="${x + w - 46}" y="${y + h - 46}" width="34" height="34" rx="9" fill="${A}"/>${icon("send", x + w - 37, y + h - 37, INK, 1.35)}`;
}

function dashboard() {
  const H = 670;
  const r2 = 188, r3 = 450;
  return `${svgOpen(W, H)}
<defs>${hatchDef("bh")}
  <clipPath id="dc"><rect x="1" y="1" width="${W - 2}" height="${H - 2}" rx="22"/></clipPath>
</defs>
${STYLE}
<g clip-path="url(#dc)">
  <rect width="${W}" height="${H}" fill="${BG}"/>
  ${header()}
  ${kpis(80, 96)}
  ${ledger(X0, r2, 210, 250)}
  ${weekdayHeat(X0 + 222, r2, 410, 250)}
  ${donut(X0 + 644, r2, 204, 250)}
  ${insight(X0, r3, 250, 200)}
  ${monthChart(X0 + 262, r3, 320, 200)}
  ${ask(X0 + 594, r3, 254, 200)}
  <text class="t mut" x="${X1}" y="${H - 6}" font-size="8" text-anchor="end" opacity=".5">updated ${new Date().toISOString().slice(0, 10)}</text>
</g>
<rect x="1" y="1" width="${W - 2}" height="${H - 2}" rx="22" stroke="${LINE}" stroke-opacity=".08"/>
</svg>`;
}

// ---------- cards under the dashboard ----------
const LANG_COLORS = { Python: "#3572A5", TypeScript: "#3178c6", JavaScript: "#f1e05a" };
function repoCard(f, idx) {
  const r = D.repos.find((x) => x.name.toLowerCase() === f.repo.toLowerCase()) ?? { name: f.repo };
  const sl = slot(2, idx % 2), w = sl.w, h = 176;
  const desc = f.description ?? cfg.descriptionOverrides?.[r.name] ?? r.description ?? (r.language ? `A ${r.language} project.` : "");
  const lines = wrap(desc, 50, 2);
  const lang = f.language ?? r.language ?? "Repo";
  const lw = tw(lang, 10.5) + 30;
  const tag = f.tag ? badge(28 + lw + 8, h - 44, f.tag, "note", 9.5) : null;
  const body = `
  <text class="t cap" x="28" y="38">PROJECT ${String(idx + 1).padStart(2, "0")}</text>
  <text class="t" x="28" y="70" font-size="21" letter-spacing="-.3">${esc(clip(f.title ?? r.name, 28))}</text>
  ${lines.map((l, i) => `<text class="t mut" x="28" y="${97 + i * 17}" font-size="12">${esc(l)}</text>`).join("")}
  <g transform="translate(28 ${h - 44})"><rect width="${lw}" height="22" rx="7" fill="${INSET}" stroke="${LINE}" stroke-opacity=".08"/>
    <circle cx="13" cy="11" r="3.5" fill="${(f.language && LANG_COLORS[f.language]) || r.color || A}"/><text class="t" x="22" y="15" font-size="10.5">${esc(lang)}</text></g>
  ${tag ? tag.svg : ""}
  ${tag && /LIVE/i.test(f.tag) ? `<circle class="live" cx="${28 + lw + 8 + tag.w + 10}" cy="${h - 33}" r="3" fill="${A}"/>` : ""}
  ${arrowBtn(w - 44, 44, 16)}`;
  return card(w, h, body, "r" + idx, sl);
}

function aboutCard() {
  const w = 880;
  const lines = wrap(cfg.intro ?? cfg.tagline, 96, 4);
  const textTop = 76, factY = textTop + lines.length * 24 + 10, h = factY + 28 + 28;
  let x = 28;
  const facts = (cfg.facts ?? []).map((f) => {
    const fw = tw(f, 11) * 0.97 + 32;
    const g = `<g transform="translate(${x} ${factY})"><rect width="${fw}" height="26" rx="8" fill="${INSET}" stroke="${LINE}" stroke-opacity=".08"/>
      <rect x="12" y="10" width="6" height="6" rx="1.5" fill="${A}"/><text class="t" x="25" y="17.3" font-size="11" fill="#dcdcdc">${esc(f)}</text></g>`;
    x += fw + 8; return g;
  }).join("");
  const body = `
  <text class="t cap" x="28" y="40">ABOUT</text>
  ${lines.map((l, i) => `<text class="t" x="28" y="${textTop + i * 24}" font-size="15.5" fill="#e6e6e6">${esc(l)}</text>`).join("")}
  ${facts}`;
  return card(w, h, body, "ab");
}

function linkCard(l, i) {
  const sl = slot((cfg.links ?? []).length, i), w = sl.w, h = 92;
  const body = `
  <rect x="20" y="22" width="34" height="34" rx="10" fill="${A}" fill-opacity=".14"/>
  ${icon(l.icon, 27.5, 29.5, A, 1.6).replace('stroke="#262626"', `stroke="${PANEL}"`)}
  <text class="t cap" x="66" y="35">${esc(l.label.toUpperCase())}</text>
  <text class="t" x="66" y="54" font-size="13">${esc(clip(l.value, 24))}</text>
  ${arrowBtn(w - 34, 39, 12)}`;
  return card(w, h, body, "lk" + i, sl);
}

// ---------- write ----------
await mkdir(OUT, { recursive: true });
const files = { "dashboard.svg": dashboard() };
TABS.forEach((t, i) => (files[`tab-${t.label.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.svg`] = tabCard(t, i)));
FEATURED.forEach((f, i) => (files[`repo-${f.repo}.svg`] = repoCard(f, i)));
files["about.svg"] = aboutCard();
(cfg.links ?? []).forEach((l, i) => (files[`link-${l.label.toLowerCase()}.svg`] = linkCard(l, i)));
// drop cards this version no longer makes (avatar files and anything not .svg are left alone)
for (const f of await readdir(OUT)) if (f.endsWith(".svg") && !files[f]) await unlink(join(OUT, f));
for (const [n, svg] of Object.entries(files)) await writeFile(join(OUT, n), svg);
console.log(`wrote ${Object.keys(files).length} cards · ${total} contributions · ${activeDays} active days · streak ${current}/${longest}${D.avatar ? " · avatar embedded" : " · no avatar (initials)"}`);

// README.md is written from the config too, so the cards, links and text always match.
// Every card link carries this run's version, which busts GitHub's image cache.
{
  const v = Date.now().toString(36);
  // n images that fill a row exactly (rounded down a hair so rounding never wraps the last one)
  const share = (n) => `${Math.floor((100 / n) * 1e4) / 1e4}%`;
  const img = (file, alt, width) => `<img src="assets/${file}?v=${v}" alt="${esc(alt)}" width="${width}"/>`;
  const site = `https://${cfg.website}`;
  const cards = FEATURED.map((f) => {
    const href = f.url ?? `https://github.com/${cfg.login}/${f.repo}`;
    return `<a href="${href}">${img(`repo-${f.repo}.svg`, `${f.title ?? f.repo}: ${f.description ?? ""}`, share(2))}</a>`;
  });
  const rows = []; for (let i = 0; i < cards.length; i += 2) rows.push(cards.slice(i, i + 2).join(""));
  // a tab's url may be an in-page anchor such as #projects
  const tabs = TABS.map((t) => `<a href="${t.url}">${img(`tab-${t.label.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.svg`, t.label, share(TABS.length))}</a>`);
  const links = (cfg.links ?? []).map((l) => `<a href="${l.url}">${img(`link-${l.label.toLowerCase()}.svg`, `${l.label}: ${l.value}`, share((cfg.links ?? []).length))}</a>`);
  const dashAlt = `${cfg.displayName}: ${cfg.tagline} ${fmt(total)} contributions in the last year; longest streak ${longest} days; ` +
    `stack: ${(cfg.stack ?? []).map(([g, items]) => `${g}: ${items.join(", ")}`).join("; ")}.`;
  const md = `<div align="center">

${tabs.join("")}
<a href="${site}">${img("dashboard.svg", dashAlt, "100%")}</a>
<a name="projects"></a>
${rows.join("\n")}
${img("about.svg", `About: ${cfg.intro ?? ""} ${(cfg.facts ?? []).join(". ")}.`, "100%")}
${links.join("")}

</div>
`;
  await writeFile(join(ROOT, "README.md"), md);
}
