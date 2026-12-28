// Shared, side-effect-free logic used by the browser (app.js) and by scripts/ (Node).
// Data comes in as plain objects loaded from data/*.json.

export const DATA_FILES = ["sources", "skills", "rules", "avoid", "daily", "phases", "disagreements", "bands", "synonyms", "topics"];

/* ---------- sources ---------- */

/** PDF page number (1-based) for a booklet reference. */
export function pdfPage(ref, sources) {
  const book = sources.books[ref.book];
  if (!book) throw new Error(`Ukendt kilde: ${ref.book}`);
  if (book.spreads) {
    // Mad til børn: PDF page n holds printed pages 2(n-1) and 2(n-1)+1; page 1 is the cover.
    const first = parseInt(String(ref.page).split(/[–-]/)[0], 10);
    return first <= 1 ? 1 : Math.floor(first / 2) + 1;
  }
  return Number(ref.page) + (book.pdfOffset || 0);
}

export const pdfUrl = (ref, sources) => `${sources.books[ref.book].url}#page=${pdfPage(ref, sources)}`;

/** Short visible label, e.g. "MtS 13" or "MtB 10–11". */
export const refLabel = (ref, sources) => `${sources.books[ref.book].short} ${ref.page}`;

/* ---------- age ---------- */

export const mdr = m => (m < 12 ? `${String(m).replace(".", ",")} mdr.` : `${String(m / 12).replace(".", ",")} år`);

/** Age from a yyyy-mm-dd birth date, using local dates (not UTC). */
export function ageOf(dobString, today = new Date()) {
  if (!dobString) return null;
  const [y, m, d] = dobString.split("-").map(Number);
  if (!y || !m || !d) return null;
  const b = new Date(y, m - 1, d);
  const t = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  if (t < b) return { mo: 0, days: 0, f: -1, unborn: true };
  let mo = (t.getFullYear() - b.getFullYear()) * 12 + (t.getMonth() - b.getMonth());
  if (t.getDate() < b.getDate()) mo--;
  const anchor = new Date(b.getFullYear(), b.getMonth() + mo, b.getDate());
  const days = Math.round((t - anchor) / 864e5);
  return { mo, days, f: mo + days / 30.44 };
}

export function ageText(a) {
  if (!a) return "Indtast fødselsdato";
  if (a.unborn) return "Ikke født endnu";
  if (a.mo >= 24) {
    const y = Math.floor(a.mo / 12), r = a.mo % 12;
    return `${y} år${r ? ` og ${r} mdr.` : ""}`;
  }
  const w = Math.floor(a.days / 7);
  const rest = w ? ` og ${w} uge${w > 1 ? "r" : ""}` : a.days ? ` og ${a.days} dag${a.days > 1 ? "e" : ""}` : "";
  return `${a.mo} måned${a.mo === 1 ? "" : "er"}${rest}`;
}

/* ---------- suggestions ---------- */

/** Split rules into now / next / past for an age (months, fractional) and a set of ticked skill ids. */
export function classify(rules, f, checked) {
  const now = [], next = [], past = [];
  for (const r of rules) {
    if (r.max && f >= r.max + 0.5) { past.push(r); continue; }
    const miss = r.needs.filter(n => !checked.has(n));
    if (f >= r.min && !miss.length) now.push(r);
    else if (r.min - f <= 4 || (f >= r.min && miss.length)) next.push({ ...r, miss });
  }
  next.sort((x, y) => Math.max(x.min, f) - Math.max(y.min, f) || x.miss.length - y.miss.length);
  return { now, next, past };
}

export const rangeFor = (ranges, f) => ranges.find(r => f >= r.from && f < r.to) || null;

/* ---------- search documents ---------- */

/**
 * Every searchable point on the site, with a stable id. `parts` are the statements the point consists of
 * (a meal in a day plan, one source's position, a remark); joined with spaces they are the point's text.
 */
export function buildDocs(D) {
  const docs = [];
  const add = (id, title, parts, sources) => {
    parts = [].concat(parts).filter(Boolean);
    docs.push({ id, title, parts, text: parts.join(" "), sources: sources.filter(s => s.book) });
  };
  const sentences = xs => xs.map((x, i) => (i < xs.length - 1 ? `${x}.` : x));
  for (const s of D.skills) add(`skill:${s.id}`, "Hvad kan dit barn", `${s.text}. Typisk ${s.typText}`, s.sources);
  for (const r of D.rules) add(`rule:${r.id}`, `Prøv fra ca. ${mdr(r.min)}`, [r.text, r.flag], r.sources);
  for (const x of D.avoid) add(`avoid:${x.id}`, "Undgå eller begræns", [x.text, x.flag], x.sources);
  for (const d of D.daily) d.ranges.forEach((r, i) => {
    const when = r.to >= 999 ? `fra ${mdr(r.from)}` : `${mdr(r.from)} – ${mdr(r.to)}`;
    add(`daily:${d.key}:${i}`, `Hver dag (${when})`, `${d.key}: ${r.text}`, r.sources);
  });
  for (const p of D.phases) {
    p.can.forEach((c, i) => add(`phase:${p.id}:can${i}`, `${p.name}: typisk kan barnet`, c.text, c.sources));
    add(`phase:${p.id}:day`, `${p.name}: en typisk dag`, sentences(p.day.map(([w, t]) => `${w}: ${t}`)), p.daySources);
  }
  for (const d of D.disagreements)
    add(`dis:${d.id}`, `Uenighed: ${d.title}`, sentences(d.positions.map(p => `${p.who}: ${p.text}`)), d.positions.flatMap(p => p.sources));
  add("aid:choking", "Hvis maden kommer i den gale hals", [
    "Opkastningslyde i starten er normale.",
    "Kan barnet ikke hoste maden op: 5 klask mellem skulderbladene, derefter 5 tryk på nederste tredjedel af brystbenet; skift, indtil maden kommer op.",
    "Ring 112.",
    "Fejlsynkning, kvælning, galt i halsen."],
    [{ book: "mts", page: 15 }, { book: "mts", page: 23 }, { book: "sb", page: 84 }]);
  return docs;
}

/**
 * The texts to embed, in three sizes, each pointing back at the points it covers:
 *  - part:  one statement of a longer point (precise)
 *  - point: the whole point
 *  - topic: all points on one subject from data/topics.json, as a paragraph (context)
 * Points are short and their headings generic ("Prøv fra ca. 8 mdr."), so parts and points also carry the
 * title of their first topic. scripts/eval-search.mjs measures what each of these adds.
 */
export function buildChunks(docs, topics) {
  const byId = new Map(docs.map(d => [d.id, d]));
  const chunks = [];
  for (const d of docs) {
    const topic = topics.find(t => t.items.includes(d.id));
    const title = topic ? `${topic.title} – ${d.title}` : d.title;
    chunks.push({ id: d.id, size: "point", docs: [d.id], title, text: d.text });
    if (d.parts.length > 1)
      d.parts.forEach((t, i) => chunks.push({ id: `${d.id}#${i}`, size: "part", part: i, docs: [d.id], title, text: t }));
  }
  for (const t of topics)
    chunks.push({ id: `topic:${t.id}`, size: "topic", docs: t.items, title: t.title, text: t.items.map(id => byId.get(id).text.replace(/\.?$/, ".")).join(" ") });
  return chunks;
}

/**
 * Semantic search model, chosen with scripts/eval-search.mjs. It must also run without a graphics chip:
 * the "no_gather" build avoids an operation (GatherBlockQuantized) that the browser's wasm runtime lacks.
 * EmbeddingGemma 2 has no such build and therefore fails on every device without WebGPU.
 */
export const SEMANTIC = {
  model: "onnx-community/embeddinggemma-300m-ONNX",
  file: "model_no_gather",
  dtype: "q4",
  lib: "https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2/dist/transformers.min.js",
  query: q => `task: search result | query: ${q}`,
  doc: d => `title: ${d.title} | text: ${d.text}`,
  topicWeight: 0.2, // how much a point inherits from the best topic it belongs to
  keywordWeight: 0.1, // a nudge for literal matches, on top of the similarity
  // Measured on the eval queries: 0.05 keeps every answered query answered while dropping the padding, and the best
  // hit scores 0.53 or more for real questions but at most 0.50 for ones the guide has nothing on.
  maxGap: 0.05,
  minScore: 0.51,
};

/** Pack a unit vector as base64 int8 with a per-vector scale (small JSON, ample precision for ranking). */
export function packVec(v) {
  const m = Math.max(...Array.from(v, Math.abs)) || 1;
  const q = Int8Array.from(v, x => Math.round((x / m) * 127));
  let bin = "";
  for (const b of new Uint8Array(q.buffer)) bin += String.fromCharCode(b);
  return { s: +(m / 127).toPrecision(6), q: btoa(bin) };
}
export function unpackVec({ s, q }) {
  const bin = atob(q), out = new Float32Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = ((bin.charCodeAt(i) << 24) >> 24) * s;
  return out;
}
export const dot = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };

/** Small, stable string hash (FNV-1a) so the browser can tell whether a stored embedding is stale. */
export function hash(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(36);
}

/* ---------- keyword search (BM25) ---------- */

const STOP = new Set(("og i at er en et det de der til på med for som af kan du har ikke skal den man barnet barn dit eller om så når fra hvor hvilken hvilket hvilke være bliver blive vil kunne skulle få får gør vores jeres os sin sit sine hun han hende ham min mit mine hvad hvordan hvornår må vi jeg the a an of to and is in it be for on can how what when should my does do i my your baby we he she his her him if are need needs have has get got would could there they them which who").split(" "));
export const stem = w => w.replace(/(ernes|erne|ene|ende|ede|ens|ets|er|en|et|e|s)$/, "").slice(0, 12) || w;
export const tokens = s => (s.toLowerCase().normalize("NFC").match(/[a-zæøå0-9]+/g) || []).filter(w => w.length > 1 && !STOP.has(w));

export function buildIndex(docs) {
  const df = new Map();
  let total = 0;
  const entries = docs.map(d => {
    const words = tokens(`${d.title} ${d.text}`).map(stem);
    const tf = new Map();
    for (const w of words) tf.set(w, (tf.get(w) || 0) + 1);
    for (const w of tf.keys()) df.set(w, (df.get(w) || 0) + 1);
    total += words.length;
    return { doc: d, tf, len: words.length };
  });
  return { entries, df, avg: total / Math.max(1, docs.length), N: docs.length };
}

/** Query terms with weights: the word itself 1, synonyms 0.8. English plurals fall back to the singular. */
export function queryTerms(q, synonyms) {
  const terms = new Map();
  for (const w of tokens(q)) {
    terms.set(stem(w), 1);
    const syn = synonyms[w] || synonyms[w.replace(/(es|s)$/, "")] || synonyms[w.replace(/s$/, "")] || "";
    for (const s of syn.split(" ").filter(Boolean))
      for (const t of tokens(s)) if (!terms.has(stem(t))) terms.set(stem(t), 0.8);
  }
  return terms;
}

/**
 * BM25 scores keyed by doc id (only docs with a score > 0), scaled by how many of the query's words the doc
 * covers (directly or by a synonym), so one shared word does not beat a point that matches the whole question.
 */
export function bm25(index, q, synonyms) {
  const terms = queryTerms(q, synonyms);
  const words = [...new Set(tokens(q))].map(w => [...queryTerms(w, synonyms).keys()]);
  const out = new Map();
  for (const e of index.entries) {
    let s = 0;
    for (const [t, wt] of terms) {
      const tf = e.tf.get(t);
      if (!tf) continue;
      const n = index.df.get(t);
      s += wt * Math.log(1 + (index.N - n + 0.5) / (n + 0.5)) * (tf * 2.2) / (tf + 1.2 * (0.25 + 0.75 * e.len / index.avg));
    }
    if (s > 0) out.set(e.doc.id, s * words.filter(ts => ts.some(t => e.tf.has(t))).length / words.length);
  }
  return out;
}

export const rankScores = scores => [...scores].filter(x => x[1] > 0).sort((a, b) => b[1] - a[1]);

/** Best score a query could reasonably get, so a hit on one word out of many counts as the weak match it is. */
function fullMatch(index, q) {
  let s = 0;
  for (const w of new Set(tokens(q).map(stem))) {
    const n = index.df.get(w) || 0;
    s += Math.log(1 + (index.N - n + 0.5) / (n + 0.5)) * 1.4;
  }
  return s || 1;
}

/**
 * Smart ranking. `vecs` maps chunk id → vector, `qv` is the query vector.
 * A point scores by its best chunk (whole point or a single part), blended with its best topic, plus a small
 * keyword nudge. Returns [id, score, part] with the best first; `part` is the best-matching part of a longer point.
 */
export function smartRank(q, qv, { chunks, vecs, index, synonyms, topicWeight = SEMANTIC.topicWeight, keywordWeight = SEMANTIC.keywordWeight }) {
  const own = new Map(), part = new Map(), topic = new Map();
  for (const c of chunks) {
    const v = vecs.get(c.id);
    if (!v) continue;
    const x = dot(qv, v);
    if (c.size === "part" && x > (part.get(c.docs[0])?.x ?? -1)) part.set(c.docs[0], { x, i: c.part });
    const into = c.size === "topic" ? topic : own;
    for (const id of c.docs) into.set(id, Math.max(into.get(id) ?? -1, x));
  }
  const kw = bm25(index, q, synonyms), full = fullMatch(index, q);
  return [...own].map(([id, x]) => [
    id,
    (1 - topicWeight) * x + topicWeight * (topic.get(id) ?? x) + keywordWeight * Math.min(1, (kw.get(id) || 0) / full),
    part.get(id)?.i ?? null,
  ]).sort((a, b) => b[1] - a[1]);
}

/** The results worth showing: close to the best one, or none when even the best is not about the query. */
export function relevant(ranked, { maxGap, minScore } = SEMANTIC) {
  const best = ranked[0]?.[1] ?? 0;
  return best < minScore ? [] : ranked.filter(r => r[1] >= best - maxGap);
}
