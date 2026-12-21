#!/usr/bin/env node
/* ============================================================
   TVFLIX — Étape 3 : health-check serveur des flux iptv-org
   ------------------------------------------------------------
   Plus précis que la version navigateur : lit les codes HTTP réels.
   Prévu pour un cron quotidien : node tvflix-healthcheck.mjs

   Usage :
     node tvflix-healthcheck.mjs                        → France, 60 chaînes
     node tvflix-healthcheck.mjs --country US --top 100
     node tvflix-healthcheck.mjs --out rapport.json

   Sortie : health-report.json
     { country, generatedAt, summary:{tested,up,down}, channels:[…] }
   → sert ensuite à peupler la table streams.status de la base.
============================================================ */
import fs from "node:fs/promises";

const API = "https://iptv-org.github.io/api/";
const args = process.argv.slice(2);
const arg = (name, def) => { const i = args.indexOf("--" + name); return i >= 0 ? args[i + 1] : def; };

const COUNTRY   = (arg("country", "FR")).toUpperCase();
const TOP       = parseInt(arg("top", "60"));
const OUT       = arg("out", "health-report.json");
const TIMEOUT   = parseInt(arg("timeout", "8000"));
const CONCURRENCY = parseInt(arg("concurrency", "5"));

// Chaînes populaires testées en priorité (Étape 1) — à enrichir par pays
const POP_FIRST = ["France 24","franceinfo","France 2","France 3","France 4","France 5",
  "BFM","CNEWS","LCI","Arte","TV5Monde","Euronews"];

const j = async n => (await fetch(API + n)).json();
console.log("⏳ Téléchargement des données iptv-org…");
const [channels, streams] = await Promise.all([j("channels.json"), j("streams.json")]);

// Flux par chaîne : HTTPS, sans label d'abord, puis qualité max
const byChannel = new Map();
for (const s of streams){
  if (!s.channel || !/^https:/i.test(s.url)) continue;
  const geo = /geo/i.test([].concat(s.labels || s.label || []).join(" "));
  if (!byChannel.has(s.channel)) byChannel.set(s.channel, []);
  byChannel.get(s.channel).push({ url:s.url, quality:s.quality || "", geo });
}
for (const l of byChannel.values())
  l.sort((a,b) => (a.geo - b.geo) || (parseInt(b.quality) || 0) - (parseInt(a.quality) || 0));

const popRank = c => {
  const i = POP_FIRST.findIndex(n => c.name.toLowerCase().includes(n.toLowerCase()));
  return i === -1 ? 999 : i;
};
const targets = channels
  .filter(c => c.country === COUNTRY && !c.is_nsfw && byChannel.has(c.id))
  .sort((a,b) => popRank(a) - popRank(b) || a.name.localeCompare(b.name))
  .slice(0, TOP);

/* Teste un manifeste HLS : vérifie le code HTTP ET le contenu (#EXTM3U). */
async function probe(url){
  const t0 = Date.now();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT);
  try{
    const r = await fetch(url, { signal: ctrl.signal, redirect: "follow" });
    if (!r.ok) return { status: "down", http: r.status, ms: Date.now() - t0 };
    const txt = await r.text();
    return txt.trimStart().startsWith("#EXTM3U")
      ? { status: "up", ms: Date.now() - t0 }
      : { status: "down", http: r.status, reason: "not-m3u", ms: Date.now() - t0 };
  }catch(e){
    return { status: "down", error: String(e.cause?.code || e.name), ms: Date.now() - t0 };
  }finally{
    clearTimeout(timer);
  }
}

/* Exécution avec concurrence limitée pour ne pas marteler les serveurs. */
console.log(`🩺 Health-check : ${targets.length} chaînes (${COUNTRY}), ${CONCURRENCY} en parallèle…\n`);
const report = [];
let index = 0, up = 0, down = 0;

async function worker(){
  while (index < targets.length){
    const ch = targets[index++];
    const results = [];
    for (const s of byChannel.get(ch.id).slice(0, 3)){
      const r = await probe(s.url);
      results.push({ ...r, url: s.url, geo: s.geo, quality: s.quality });
      if (r.status === "up") break;   // le premier flux qui répond gagne
    }
    const best = results.some(r => r.status === "up") ? "up" : "down";
    best === "up" ? up++ : down++;
    const ok = results.find(r => r.status === "up");
    console.log(`${best === "up" ? "✅" : "❌"} ${ch.name}${ok ? ` (${ok.ms} ms)` : ""}`);
    report.push({
      id: ch.id, name: ch.name, country: ch.country, status: best,
      workingStream: ok ? ok.url : null,
      streams: results, checkedAt: new Date().toISOString()
    });
  }
}
await Promise.all(Array.from({ length: CONCURRENCY }, worker));

const out = {
  country: COUNTRY,
  generatedAt: new Date().toISOString(),
  summary: { tested: targets.length, up, down },
  channels: report
};
await fs.writeFile(OUT, JSON.stringify(out, null, 2));
console.log(`\n→ ${up}/${targets.length} flux OK · rapport écrit dans ${OUT}`);
console.log("  En production : importer ce rapport dans la table streams (status, last_checked_at)");
