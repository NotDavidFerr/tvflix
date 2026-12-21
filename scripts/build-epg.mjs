#!/usr/bin/env node
/* ============================================================
   TVFLIX — conversion du guide XMLTV en petits fichiers JSON par pays,
   avec les notes TMDB des films et séries.
   ------------------------------------------------------------
   Entrées : guide.xml (sortie de « npm run grab » d'iptv-org/epg),
             tvflix.channels.xml et selection.json (select-channels.mjs).
   Sorties : <out>/index.json  { generated, countries:{FR:17,…}, tmdb }
             <out>/FR.json     { generated, channels:[{id,name}], progs:{id:[[début,fin,titre,résumé,genre,sous-titre,année,note,votes]]} }
             (début/fin en secondes Unix)
   Notes : variable d'environnement TMDB_TOKEN (« jeton d'accès en lecture »
   de l'API TMDB). Sans elle, pas d'étoiles, le reste fonctionne.

   Usage :
     node scripts/build-epg.mjs --xml work/guide.xml --work work --out site/data/epg [--cache work/tmdb-cache.json] [--tmdb-max 4000]
   ============================================================ */
import fs from "node:fs/promises";
import path from "node:path";

const arg = (k, d) => { const i = process.argv.indexOf("--" + k); return i > -1 ? process.argv[i + 1] : d; };
const XML = arg("xml", "work/guide.xml"), WORK = arg("work", "work"), OUT = arg("out", "site/data/epg");
const CACHE = arg("cache", path.join(WORK, "tmdb-cache.json")), TMDB_MAX = +arg("tmdb-max", 4000);
const TOKEN = process.env.TMDB_TOKEN || "";
const API = "https://iptv-org.github.io/api/";

/* ---------- lecture XMLTV ---------- */
const ENT = { amp:"&", lt:"<", gt:">", quot:'"', apos:"'" };
const dec = s => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e) =>
  e[0] === "#" ? String.fromCodePoint(e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : +e.slice(1)) : (ENT[e] ?? m)).trim();
const tag = (body, t) => { const m = body.match(new RegExp(`<${t}\\b[^>]*>([\\s\\S]*?)</${t}>`)); return m ? dec(m[1]) : ""; };
const tags = (body, t) => [...body.matchAll(new RegExp(`<${t}\\b[^>]*>([\\s\\S]*?)</${t}>`, "g"))].map(x => dec(x[1]));
function xmltvTime(s){   // "20261221200000 +0100"
  const m = String(s).match(/^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)?\s*([+-]\d{4})?/);
  if (!m) return NaN;
  const [, Y, Mo, D, h, mi, se = "00", tz = "+0000"] = m;
  const off = (tz[0] === "-" ? -1 : 1) * (+tz.slice(1, 3) * 60 + +tz.slice(3, 5));
  return Date.UTC(+Y, +Mo - 1, +D, +h, +mi, +se) / 1000 - off * 60;
}

/* ---------- genre ---------- */
const RULES = [
  ["sport", /sport|football|soccer|rugby|tennis|basket|f[uú]tbol|futebol|calcio|cyclisme|ciclismo|formule ?1|formula ?1|\bnba\b|\bnfl\b|golf|handball|athl[eé]tisme|boxe|boxing/],
  ["doc",   /documentaire|documentary|documental|dokument|\bdoku|\bdocu|reportage|wissen/],
  ["film",  /\bfilm|movie|cin[eé]ma|pel[ií]cula|filme|spielfilm|t[eé]l[eé]film|\bkino/],
  ["serie", /s[eé]rie|series|feuilleton|sitcom|\bsoap|telenovela|episode/],
  ["jeune", /jeunesse|enfant|\bkids?\b|children|dessin anim|cartoon|infantil|kinder|animation/],
  ["info",  /\binfo|news|journal|actualit|noticias|nachrichten|notizie|telegiornale|politi|m[eé]t[eé]o|weather|d[eé]bat/],
  ["divert",/divertissement|entertainment|\bjeu|game ?show|vari[eé]t|talk|\bshow|musique|music|r[eé]alit|reality|humou?r|comedy/]
];
const genreOf = (cats, title) => { const s = (cats.join(" ") + " " + title).toLowerCase(); for (const [g, re] of RULES) if (re.test(s)) return g; return "mag"; };

/* ---------- TMDB ---------- */
let cache = {};
try { cache = JSON.parse(await fs.readFile(CACHE, "utf8")); } catch {}
const norm = s => String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
let lookups = 0, hits = 0;
async function tmdb(kind, title, year, lang){
  const key = `${kind}|${norm(title)}|${year || ""}`;
  const c = cache[key];
  if (c && (c.r || Date.now() - c.t < 30 * 864e5)) return c.r ? c : null;   // échec : on réessaie au bout de 30 jours
  if (!TOKEN || lookups >= TMDB_MAX) return null;
  lookups++;
  const u = new URL(`https://api.themoviedb.org/3/search/${kind}`);
  u.searchParams.set("query", title); u.searchParams.set("language", lang || "fr-FR"); u.searchParams.set("include_adult", "false");
  if (year && kind === "movie") u.searchParams.set("year", year);
  if (year && kind === "tv") u.searchParams.set("first_air_date_year", year);
  let res = null;
  for (let attempt = 0; attempt < 3 && !res; attempt++){
    const r = await fetch(u, { headers:{ Authorization:"Bearer " + TOKEN, accept:"application/json" } }).catch(() => null);
    if (r && r.status === 429){ await new Promise(ok => setTimeout(ok, 2000)); continue; }
    if (!r || !r.ok){ if (r && r.status === 401) throw new Error("TMDB_TOKEN refusé par TMDB (401) : vérifiez le jeton"); break; }
    res = await r.json();
  }
  const n = norm(title);
  const best = (res?.results || [])
    .filter(x => [x.title, x.original_title, x.name, x.original_name].some(t => norm(t) === n) && x.vote_count >= 20)
    .sort((a, b) => b.vote_count - a.vote_count)[0];
  const out = best ? { r: Math.round(best.vote_average * 10) / 10, v: best.vote_count, id: best.id, t: Date.now() } : { t: Date.now() };
  cache[key] = out;
  if (best) hits++;
  return best ? out : null;
}

/* ---------- traitement ---------- */
const selection = JSON.parse(await fs.readFile(path.join(WORK, "selection.json"), "utf8"));
const chXml = await fs.readFile(path.join(WORK, "tvflix.channels.xml"), "utf8");
const langOf = new Map([...chXml.matchAll(/lang="([^"]*)" xmltv_id="([^"@]+)/g)].map(x => [x[2], x[1]]));
const channels = await fetch(API + "channels.json").then(r => r.json()).catch(() => null)
  ?? JSON.parse(await fs.readFile(path.join(WORK, "channels.json"), "utf8"));
const nameOf = new Map(channels.map(c => [c.id, c.name]));

let xml = "";
try { xml = await fs.readFile(XML, "utf8"); } catch { console.log("Pas de guide.xml : aucun programme récupéré cette nuit."); }
const now = Date.now() / 1000, from = now - 12 * 3600;
const progs = new Map(), bySrc = new Map();
let total = 0, rescued = 0;
for (const m of xml.matchAll(/<programme\b([^>]*)>([\s\S]*?)<\/programme>/g)){
  const attrs = Object.fromEntries([...m[1].matchAll(/(\w+)="([^"]*)"/g)].map(x => [x[1], x[2]]));
  const full = dec(attrs.channel || ""), id = full.split("@")[0];
  const src = /@alt\d+$/.test(full) ? full.slice(full.lastIndexOf("@") + 1) : "main";
  const start = xmltvTime(attrs.start), stop = xmltvTime(attrs.stop);
  if (!id || !isFinite(start) || !isFinite(stop) || stop <= from || stop <= start) continue;
  const body = m[2], title = tag(body, "title");
  if (!title) continue;
  const cats = tags(body, "category"), year = (tag(body, "date").match(/\d{4}/) || [""])[0];
  const p = { start, stop, title, desc: tag(body, "desc").slice(0, 400), g: genreOf(cats, ""), sub: tag(body, "sub-title").slice(0, 120), year };
  if (!bySrc.has(id)) bySrc.set(id, new Map());
  const m2 = bySrc.get(id);
  if (!m2.has(src)) m2.set(src, []);
  m2.get(src).push(p);
}
// Une seule source par chaîne : celle qui a la grille la plus complète (la principale en cas d'égalité)
for (const [id, m2] of bySrc){
  const best = [...m2.entries()].sort((a, b) => b[1].length - a[1].length || (a[0] === "main" ? -1 : 1))[0];
  progs.set(id, best[1]); total += best[1].length;
  if (best[0] !== "main") rescued++;
}
for (const list of progs.values()){
  list.sort((a, b) => a.start - b.start);
  for (let i = list.length - 1; i > 0; i--) if (list[i].start === list[i - 1].start) list.splice(i, 1);   // doublons
}

// Notes TMDB pour les films et séries (une recherche par titre distinct)
if (TOKEN){
  const todo = new Map();
  for (const [id, list] of progs) for (const p of list) if (p.g === "film" || p.g === "serie"){
    const kind = p.g === "film" ? "movie" : "tv", lang = langOf.get(id);
    const k = `${kind}|${norm(p.title)}|${p.year}`;
    if (!todo.has(k)) todo.set(k, { kind, title: p.title, year: p.year, lang: lang ? `${lang}` : "fr", ps: [] });
    todo.get(k).ps.push(p);
  }
  const jobs = [...todo.values()];
  for (let i = 0; i < jobs.length; i += 8){
    await Promise.all(jobs.slice(i, i + 8).map(async j => {
      const r = await tmdb(j.kind, j.title, j.year, j.lang);
      if (r) for (const p of j.ps){ p.r = r.r; p.v = r.v; }
    }));
  }
  await fs.mkdir(path.dirname(CACHE), { recursive: true });
  await fs.writeFile(CACHE, JSON.stringify(cache));
  console.log(`TMDB : ${todo.size} titres de films/séries, ${lookups} nouvelles recherches, ${hits} nouvelles notes trouvées`);
} else console.log("TMDB_TOKEN absent : pas de notes cette fois.");

await fs.mkdir(OUT, { recursive: true });
const index = { generated: new Date().toISOString(), tmdb: !!TOKEN, countries: {} };
for (const [cc, ids] of Object.entries(selection)){
  const have = ids.filter(id => progs.get(id)?.length);
  if (!have.length) continue;
  const data = { generated: index.generated, country: cc, channels: have.map(id => ({ id, name: nameOf.get(id) || id })), progs: {} };
  for (const id of have) data.progs[id] = progs.get(id).map(p => [p.start, p.stop, p.title, p.desc, p.g, p.sub, p.year, p.r ?? null, p.v ?? null]);
  await fs.writeFile(path.join(OUT, cc + ".json"), JSON.stringify(data));
  index.countries[cc] = have.length;
}
await fs.writeFile(path.join(OUT, "index.json"), JSON.stringify(index));
console.log(`${rescued} chaînes sauvées par une source de secours`);
console.log(`${total} programmes, ${Object.keys(index.countries).length} pays avec programmes → ${OUT}`);
