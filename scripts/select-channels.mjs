#!/usr/bin/env node
/* ============================================================
   TVFLIX — choix des chaînes dont on récupère les programmes
   ------------------------------------------------------------
   Pour chaque pays : d'abord les chaînes officielles (liste faite à la
   main dans index.html), puis d'autres chaînes jusqu'à --per-country,
   en ne gardant que celles qui ont un flux ET une source de programmes
   en état de marche (🟢 dans SITES.md de iptv-org/epg).
   Sortie : un fichier *.channels.xml pour l'outil « grab » d'iptv-org/epg,
   et selection.json (ordre d'affichage par pays) pour build-epg.mjs.

   Usage :
     node scripts/select-channels.mjs --epg epg --out work [--per-country 12]
     (--api dossier : lire channels/streams/guides.json en local au lieu d'Internet)
   ============================================================ */
import fs from "node:fs/promises";
import path from "node:path";

const arg = (k, d) => { const i = process.argv.indexOf("--" + k); return i > -1 ? process.argv[i + 1] : d; };
const EPG = arg("epg", "epg"), OUT = arg("out", "work"), PER = +arg("per-country", 12), API_DIR = arg("api", null);
const ROOT = path.dirname(path.dirname(new URL(import.meta.url).pathname));
const API = "https://iptv-org.github.io/api/";

async function load(name){
  if (API_DIR) return JSON.parse(await fs.readFile(path.join(API_DIR, name), "utf8"));
  const r = await fetch(API + name); if (!r.ok) throw new Error(name + " : HTTP " + r.status); return r.json();
}

// 1. Liste officielle, lue dans index.html (const OFFICIAL = { FR:[...], ... };)
const html = await fs.readFile(path.join(ROOT, "index.html"), "utf8");
const m = html.match(/const OFFICIAL = (\{[\s\S]*?\});/);
if (!m) throw new Error("Liste OFFICIAL introuvable dans index.html");
const OFFICIAL = JSON.parse(m[1].replace(/^\s*([A-Z]{2}):/gm, '"$1":'));

// 2. Sources de programmes en état de marche
let okSites = null;
try {
  const md = await fs.readFile(path.join(EPG, "SITES.md"), "utf8");
  okSites = new Set([...md.matchAll(/<a href="sites\/([^"]+)">[^<]*<\/a><\/td><td[^>]*>\d+<\/td><td[^>]*>🟢/g)].map(x => x[1]));
  console.log(`${okSites.size} sources de programmes en état de marche`);
} catch { console.log("SITES.md absent : toutes les sources sont acceptées"); }

const [channels, streams, guides] = await Promise.all([load("channels.json"), load("streams.json"), load("guides.json")]);
const withStream = new Set(streams.filter(s => s.channel && /^https:/i.test(s.url)).map(s => s.channel));
const byId = new Map(channels.map(c => [c.id, c]));
const guidesBy = new Map();
for (const g of guides){
  if (!g.channel || !g.site || (okSites && !okSites.has(g.site))) continue;
  if (!guidesBy.has(g.channel)) guidesBy.set(g.channel, []);
  guidesBy.get(g.channel).push(g);
}

// 3. Sélection par pays
const CAT_ORDER = ["general", "news", "entertainment", "movies", "series", "sports", "documentary", "kids", "culture"];
const catRank = c => { const r = Math.min(...(c.categories || []).map(x => { const i = CAT_ORDER.indexOf(x); return i < 0 ? 99 : i; })); return isFinite(r) ? r : 99; };
const eligible = id => withStream.has(id) && guidesBy.has(id) && byId.has(id) && !byId.get(id).is_nsfw && !byId.get(id).closed;
const byCountry = new Map();
for (const c of channels) if (c.country && eligible(c.id)) { if (!byCountry.has(c.country)) byCountry.set(c.country, []); byCountry.get(c.country).push(c); }

const selection = {};
for (const [cc, list] of byCountry){
  const off = (OFFICIAL[cc] || []).filter(eligible);
  const rest = list.filter(c => !off.includes(c.id)).sort((a, b) => catRank(a) - catRank(b) || a.name.localeCompare(b.name));
  selection[cc] = off.concat(rest.map(c => c.id)).slice(0, Math.max(PER, off.length));
}

// 4. Pour chaque chaîne, jusqu'à 3 sources, de la plus sûre à la moins sûre (celle qui couvre le plus de chaînes
//    du pays d'abord). Si la première source est bloquée ou vide, build-epg prendra la suivante.
//    Les sources de secours reçoivent un identifiant à part (Chaine.fr@alt1, @alt2) pour ne pas mélanger les grilles.
const SOURCES = 3;
const esc = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
const lines = [];
for (const [cc, ids] of Object.entries(selection)){
  const siteCount = new Map();
  for (const id of ids) for (const g of guidesBy.get(id)) siteCount.set(g.site, (siteCount.get(g.site) || 0) + 1);
  for (const id of ids){
    const sorted = guidesBy.get(id).slice().sort((a, b) => (siteCount.get(b.site) - siteCount.get(a.site)) || (a.feed ? 1 : 0) - (b.feed ? 1 : 0));
    const seen = new Set();
    for (const g of sorted){
      if (seen.has(g.site)) continue;
      const k = seen.size;
      seen.add(g.site);
      const xmltv = k ? `${id}@alt${k}` : (g.feed ? `${id}@${g.feed}` : id);
      lines.push(`  <channel site="${esc(g.site)}" site_id="${esc(g.site_id)}" lang="${esc(g.lang || "")}" xmltv_id="${esc(xmltv)}">${esc(byId.get(id).name)}</channel>`);
      if (seen.size >= SOURCES) break;
    }
  }
}
console.log(`${lines.length} demandes de grilles (avec les sources de secours)`);
await fs.mkdir(OUT, { recursive: true });
await fs.writeFile(path.join(OUT, "tvflix.channels.xml"), `<?xml version="1.0" encoding="UTF-8"?>\n<channels>\n${lines.join("\n")}\n</channels>\n`);
await fs.writeFile(path.join(OUT, "selection.json"), JSON.stringify(selection));
const nb = Object.values(selection).reduce((s, l) => s + l.length, 0);
console.log(`${nb} chaînes retenues dans ${Object.keys(selection).length} pays → ${path.join(OUT, "tvflix.channels.xml")}`);
