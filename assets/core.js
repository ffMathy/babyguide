// Shared, side-effect-free logic used by the browser (app.js) and by scripts/ (Node).
// Data comes in as plain objects loaded from data/*.json.

export const DATA_FILES = ["sources", "skills", "rules", "avoid", "daily", "phases", "disagreements", "bands", "synonyms"];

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

/** Every searchable point on the site, with a stable id. */
export function buildDocs(D) {
  const docs = [];
  const add = (id, title, text, sources) => docs.push({ id, title, text, sources: sources.filter(s => s.book) });
  for (const s of D.skills) add(`skill:${s.id}`, "Hvad kan dit barn", `${s.text}. Typisk ${s.typText}`, s.sources);
  for (const r of D.rules) add(`rule:${r.id}`, `Prøv fra ca. ${mdr(r.min)}`, r.text + (r.flag ? ` ${r.flag}` : ""), r.sources);
  for (const x of D.avoid) add(`avoid:${x.id}`, "Undgå eller begræns", x.text + (x.flag ? ` ${x.flag}` : ""), x.sources);
  for (const d of D.daily) d.ranges.forEach((r, i) => {
    const when = r.to >= 999 ? `fra ${mdr(r.from)}` : `${mdr(r.from)} – ${mdr(r.to)}`;
    add(`daily:${d.key}:${i}`, `Hver dag (${when})`, `${d.key}: ${r.text}`, r.sources);
  });
  for (const p of D.phases) {
    p.can.forEach((c, i) => add(`phase:${p.id}:can${i}`, `${p.name}: typisk kan barnet`, c.text, c.sources));
    add(`phase:${p.id}:day`, `${p.name}: en typisk dag`, p.day.map(([w, t]) => `${w}: ${t}`).join(". "), p.daySources);
  }
  for (const d of D.disagreements)
    add(`dis:${d.id}`, `Uenighed: ${d.title}`, d.positions.map(p => `${p.who}: ${p.text}`).join(". "), d.positions.flatMap(p => p.sources));
  add("aid:choking", "Hvis maden kommer i den gale hals",
    "Opkastningslyde i starten er normale. Kan barnet ikke hoste maden op: 5 klask mellem skulderbladene, derefter 5 tryk på nederste tredjedel af brystbenet; skift, indtil maden kommer op. Ring 112. Fejlsynkning, kvælning, galt i halsen.",
    [{ book: "mts", page: 15 }, { book: "mts", page: 23 }, { book: "sb", page: 84 }]);
  return docs;
}

/**
 * Semantic search model. Chosen with scripts/eval-models.mjs (Danish queries against this site's own items):
 * EmbeddingGemma 2 gave the best retrieval of the browser-runnable models tested. Only the text encoder is loaded.
 */
export const SEMANTIC = {
  model: "onnx-community/embeddinggemma-2-ONNX",
  dtype: "q4",
  lib: "https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2/dist/transformers.min.js",
  query: q => `task: search result | query: ${q}`,
  doc: d => `title: ${d.title} | text: ${d.text}`,
  merge: { k: 6, weight: 0.5 },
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

const STOP = new Set(("og i at er en et det de der til på med for som af kan du har ikke skal den man barnet barn dit eller om så når fra hun han hende ham min mit mine hvad hvordan hvornår må vi jeg the a an of to and is in it be for on can how what when should my does do i my your baby").split(" "));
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

/** BM25 scores keyed by doc id (only docs with a score > 0). */
export function bm25(index, q, synonyms) {
  const terms = queryTerms(q, synonyms);
  const out = new Map();
  for (const e of index.entries) {
    let s = 0;
    for (const [t, wt] of terms) {
      const tf = e.tf.get(t);
      if (!tf) continue;
      const n = index.df.get(t);
      s += wt * Math.log(1 + (index.N - n + 0.5) / (n + 0.5)) * (tf * 2.2) / (tf + 1.2 * (0.25 + 0.75 * e.len / index.avg));
    }
    if (s > 0) out.set(e.doc.id, s);
  }
  return out;
}

/**
 * Combine keyword and (optional) semantic scores.
 * Keyword scores are scaled by the best hit. Only the top `k` semantic matches count, scaled against the
 * (k+1)th, because cosine similarities from small embedding models sit in a narrow band.
 * When the keyword search finds nothing, the semantic ranking stands alone.
 */
export function mergeScores(kw, sem, { k = 6, weight = 0.4 } = {}) {
  const maxKw = Math.max(0, ...kw.values());
  const ids = new Set(kw.keys());
  let semN = null;
  if (sem && sem.size) {
    const top = [...sem].sort((a, b) => b[1] - a[1]);
    const max = top[0][1], floor = top[Math.min(k, top.length - 1)][1];
    semN = new Map(top.slice(0, k).map(([id, v]) => [id, max > floor ? (v - floor) / (max - floor) : 1]));
    for (const id of semN.keys()) ids.add(id);
  }
  const w = semN ? (kw.size ? weight : 1) : 0;
  const res = [];
  for (const id of ids) {
    const kv = maxKw ? (kw.get(id) || 0) / maxKw : 0;
    const sv = semN ? semN.get(id) || 0 : 0;
    res.push([id, (1 - w) * kv + w * sv]);
  }
  return res.filter(x => x[1] > 0).sort((a, b) => b[1] - a[1]);
}
