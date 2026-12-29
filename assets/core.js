// Shared, side-effect-free logic used by the browser (app.js) and by scripts/ (Node).
// Data comes in as plain objects loaded from data/*.json.

export const DATA_FILES = ["sources", "skills", "rules", "avoid", "daily", "phases", "disagreements", "bands", "synonyms", "topics", "questions", "offtopic"];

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
    docs.push({ id, title, parts, text: parts.join(" "), questions: ask(id), sources: sources.filter(s => s.book) });
  };
  const ask = id => D.questions?.[id] || [];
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
    add(`phase:${p.id}:day`, `${p.name}: forslag til en dag`, sentences([...p.day.map(([w, t]) => `${w}: ${t}`), p.dayNote?.replace(/\.$/, "")].filter(Boolean)), p.daySources);
  }
  for (const d of D.disagreements)
    add(`dis:${d.id}`, `Uenighed: ${d.title}`, [...sentences(d.positions.map(p => `${p.who}: ${p.text}`)), d.note], d.positions.flatMap(p => p.sources));
  add("aid:choking", "Hvis maden kommer i den gale hals", [
    "Opkastningslyde i starten er normale.",
    "Kan barnet ikke hoste maden op: læg barnet på maven langs din underarm med hovedet lavest, og giv 5 klask med flad hånd mellem skulderbladene. Hjælper det ikke, så vend barnet om på ryggen, og giv 5 tryk på den nederste tredjedel af brystbenet. Skift mellem 5 klask og 5 tryk, til maden kommer op.",
    "Trækker barnet ikke vejret: ring 112.",
    "Fejlsynkning, kvælning, galt i halsen."],
    [{ book: "mts", page: 15 }, { book: "mts", page: 23 }, { book: "sb", page: 84 }]);
  return docs;
}

/**
 * The texts to embed, in three sizes, each pointing back at the points it covers:
 *  - part:  one statement of a longer point (precise)
 *  - point: the whole point
 *  - topic: all points on one subject from data/topics.json, as a paragraph (context)
 *  - question: what parents ask when this point is the answer, from data/questions.json. Questions resemble other
 *    questions far more than they resemble the statement that answers them.
 *  - offtopic: questions the guide does not answer, from data/offtopic.json, so they can be recognised as such
 * Points are short and their headings generic ("Prøv fra ca. 8 mdr."), so parts and points also carry the
 * title of their first topic. scripts/eval-search.mjs measures what each of these adds.
 */
export function buildChunks(docs, { topics, offtopic }) {
  const byId = new Map(docs.map(d => [d.id, d]));
  const chunks = [];
  for (const d of docs) {
    const topic = topics.find(t => t.items.includes(d.id));
    const title = topic ? `${topic.title} – ${d.title}` : d.title;
    chunks.push({ id: d.id, size: "point", docs: [d.id], title, text: d.text });
    if (d.parts.length > 1)
      d.parts.forEach((t, i) => chunks.push({ id: `${d.id}#${i}`, size: "part", part: i, docs: [d.id], title, text: t }));
  }
  const question = (size, docs, text) => chunks.push({ id: `${size}:${hash(text)}`, size, docs, text });
  for (const d of docs) for (const text of d.questions) question("question", [d.id], text);
  for (const text of offtopic) question("offtopic", [], text);
  for (const t of topics)
    chunks.push({ id: `topic:${t.id}`, size: "topic", docs: t.items, title: t.title, text: t.items.map(id => byId.get(id).text.replace(/\.?$/, ".")).join(" ") });
  return chunks;
}

/* ---------- page finder ---------- */

/**
 * What the booklets themselves say, from data/pages.json: a description in our own words, a link to the page, and at
 * most one short quote per printed page. The booklets' own text is not on the site.
 */
export function buildPageDocs(pages) {
  return pages.map(p => ({ id: `page:${p.book}:${p.page}:${hash(p.title)}`, title: p.title, parts: [p.text], text: p.text,
    quote: p.quote || "", questions: p.questions, sources: [{ book: p.book, page: p.page }] }));
}
export function buildPageChunks(pageDocs, offtopic) {
  const question = (size, docs, text) => ({ id: `${size}:${hash(text)}`, size, docs, text });
  return [
    ...pageDocs.map(d => ({ id: d.id, size: "point", docs: [d.id], title: d.title, text: `${d.text} ${d.quote}`.trim() })),
    ...pageDocs.flatMap(d => d.questions.map(t => question("question", [d.id], t))),
    ...offtopic.filter(t => !/brystet/i.test(t)).map(t => question("offtopic", [], t)), // the booklets do cover sore breasts
  ];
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
  doc: d => (d.title ? `title: ${d.title} | text: ${d.text}` : SEMANTIC.query(d.text)), // questions are embedded like queries
  topicWeight: 0.2, // how much a point inherits from the best topic it belongs to
  questionWeight: 0.5, // the best matching parent question against the point's own text
  keywordWeight: 0.2, // a nudge for literal matches, on top of the similarity
  // Measured with scripts/eval-search.mjs: 0.05 shows about three answers and loses almost none; off-topic questions are
  // caught by data/offtopic.json, so the floor only stops queries that resemble nothing at all.
  maxGap: 0.05,
  minScore: 0.5,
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

const STOP = new Set(("og i at er en et det de der til på med for som af kan du har ikke skal den man barnet barn dit eller om så når fra hvor hvilken hvilket hvilke være bliver blive vil kunne skulle få får gør vores jeres os sin sit sine hun han hende ham min mit mine hvad hvordan hvornår må vi jeg the a an of to and is in it be for on can how what when should my does do i my your baby we he she his her him if are need needs have has get got would could there they them which who børn børnene babyer babyen babys måned måneder mdr gammel gamle months month old year years").split(" "));
export const stem = w => w.replace(/(ernes|erne|ene|ende|ede|ens|ets|er|en|et|e|s)$/, "").slice(0, 12) || w;
export const tokens = s => (s.toLowerCase().normalize("NFC").match(/[a-zæøå0-9]+/g) || []).filter(w => w.length > 1 && !STOP.has(w));

export function buildIndex(docs) {
  const df = new Map();
  let total = 0;
  const entries = docs.map(d => {
    const words = tokens(`${d.title} ${d.text} ${d.quote || ""} ${d.questions.join(" ")}`).map(stem);
    const tf = new Map();
    for (const w of words) tf.set(w, (tf.get(w) || 0) + 1);
    for (const w of tf.keys()) df.set(w, (df.get(w) || 0) + 1);
    total += words.length;
    return { doc: d, tf, len: words.length };
  });
  return { entries, df, avg: total / Math.max(1, docs.length), N: docs.length };
}

/** True when a and b differ by at most one typed letter (added, missing, wrong). */
function oneOff(a, b) {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  return a.length === b.length ? a.slice(i + 1) === b.slice(i + 1) : a.length > b.length ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1);
}
/**
 * The indexed words a query word stands for. A word the guide does not use itself falls back to another ending
 * (rødbeder → rødbede), the first part of a compound (torskefilet → torsk), or a typo of one letter.
 */
function indexed(index, term) {
  if (index.df.has(term) || term.length < 4) return [term];
  const near = [...index.df.keys()].filter(t => t.length >= 4
    && ((t.startsWith(term) && t.length - term.length <= 3) || (term.startsWith(t) && (t.length >= 5 || term.length - t.length <= 3))
      || (term.length >= 5 && oneOff(term, t))));
  return near.length ? near : [term];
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
  const terms = new Map();
  for (const [t, wt] of queryTerms(q, synonyms))
    for (const n of indexed(index, t)) terms.set(n, Math.max(terms.get(n) || 0, wt));
  const words = [...new Set(tokens(q))].map(w => [...queryTerms(w, synonyms).keys()].flatMap(t => indexed(index, t)));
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

/** Does the query name something the guide covers (honning, vindrue)? Words from the off-topic questions do not count. */
function namesTopic(q, { chunks, index, synonyms }) {
  const off = new Set(chunks.filter(c => c.size === "offtopic").flatMap(c => tokens(c.text).map(stem)));
  return tokens(q).some(w => !off.has(stem(w))
    && [...queryTerms(w, synonyms).keys()].flatMap(t => indexed(index, t)).some(t => index.df.has(t) && !off.has(t)));
}

/**
 * Smart ranking. `vecs` maps chunk id → vector, `qv` is the query vector.
 * A point scores by its best chunk (whole point or a single part) blended with its best topic, by the best matching
 * parent question, and by a keyword nudge. Returns [id, score, part] with the best first; `part` is the best-matching
 * part of a longer point. Returns nothing when the query is closer to a question the guide does not answer.
 */
export function smartRank(q, qv, { chunks, vecs, index, synonyms, ...weights }) {
  const { topicWeight, questionWeight, keywordWeight, strict } = { ...SEMANTIC, ...weights };
  const own = new Map(), part = new Map(), topic = new Map(), asked = new Map();
  let on = -1, off = -1;
  for (const c of chunks) {
    const v = vecs.get(c.id);
    if (!v) continue;
    const x = dot(qv, v);
    if (c.size === "offtopic") { off = Math.max(off, x); continue; }
    if (c.size === "question") on = Math.max(on, x);
    if (c.size === "part" && x > (part.get(c.docs[0])?.x ?? -1)) part.set(c.docs[0], { x, i: c.part });
    const into = { topic, question: asked }[c.size] || own;
    for (const id of c.docs) into.set(id, Math.max(into.get(id) ?? -1, x));
  }
  const kw = bm25(index, q, synonyms), full = fullMatch(index, q);
  // Turning away a real question is worse than showing a loose match, so naming something from the guide is enough.
  // Booklet pages are only an extra, so they are held back when it is close (`strict`), unless a food is named.
  const named = namesTopic(q, { chunks, index, synonyms });
  if (strict != null ? off > on - (named ? 0 : strict) : off > on && !named) return [];
  return [...own].map(([id, x]) => {
    const text = (1 - topicWeight) * x + topicWeight * (topic.get(id) ?? x);
    return [
      id,
      (1 - questionWeight) * text + questionWeight * (asked.get(id) ?? text) + keywordWeight * Math.min(1, (kw.get(id) || 0) / full),
      part.get(id)?.i ?? null,
    ];
  }).sort((a, b) => b[1] - a[1]);
}

/* ---------- misspellings ---------- */

const plainWords = s => s.toLowerCase().normalize("NFC").match(/[a-zæøåéü]+/g) || [];
/** Without a Danish keyboard: ae, oe and aa stand for æ, ø and å. */
const danish = w => w.replace(/ae/g, "æ").replace(/oe/g, "ø").replace(/aa/g, "å");
// Letters that sound alike or are typed for each other count as half a mistake.
const ALIKE = new Set(["æe", "æa", "åo", "åa", "øo", "øu", "ye", "yi", "yø", "yu", "iy", "ie", "ji", "ck", "cs", "sz", "dt", "bp", "gk", "gj", "vf", "wv", "ée", "kq"].flatMap(p => [p, p[1] + p[0]]));

/** How far apart two words are: a wrong, missing or extra letter costs 1, two swapped 0.75, one that sounds the same 0.5. */
export function misspelled(a, b, max = 2) {
  if (Math.abs(a.length - b.length) > max * 2) return Infinity;
  let before = [], prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let j = 1, c = 0; j <= b.length; j++) prev[j] = c += b[j - 1] === b[j - 2] ? 0.5 : 1;
  for (let i = 1, last = 0; i <= a.length; i++) {
    const drop = a[i - 1] === a[i - 2] ? 0.5 : 1, row = [prev[0] + drop];
    let least = row[0];
    for (let j = 1; j <= b.length; j++) {
      const same = a[i - 1] === b[j - 1] ? 0 : ALIKE.has(a[i - 1] + b[j - 1]) ? 0.5 : 1;
      row[j] = Math.min(prev[j - 1] + same, prev[j] + drop, row[j - 1] + (b[j - 1] === b[j - 2] ? 0.5 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j], before[j - 2] + 0.75);
      least = Math.min(least, row[j]);
    }
    if (least > max && last > max) return Infinity; // two rows, because a swap reaches back past one
    last = least; before = prev; prev = row;
  }
  return prev[b.length];
}

/** Which letters a word has, as bits, so most words can be passed over without comparing them letter by letter. */
const letters = w => { let m = 0; for (const c of w) m |= 1 << ("abcdefghijklmnopqrstuvwxyzæøå".indexOf(c) + 1); return m; };
const bits = m => { let n = 0; for (; m; m &= m - 1) n++; return n; };

/** The words the guide and the booklet pages use, for spotting misspelled ones. `real` is data/words.json. */
export function buildSpelling(texts, real = []) {
  const count = new Map();
  for (const w of texts.flatMap(plainWords)) count.set(w, (count.get(w) || 0) + 1);
  const stems = new Set([...count.keys()].map(stem));
  return { count, stems, real: new Set(real), targets: [...count].filter(([w]) => w.length >= 4).map(([w, n]) => ({ w, n, letters: letters(w) })) };
}

const allowed = length => (length < 5 ? 0.75 : length < 6 ? 1 : length < 9 ? 1.5 : 2);

// Too short for the general rule, but common enough to know by heart.
const SHORT = { lax: "laks", jus: "juice" };

/** The word probably meant, or the word itself when it is spelled right or nothing is close enough. */
export function respell(word, { count, stems, real, targets }) {
  const known = w => count.has(w) || real.has(w) || (w.length > 4 && stems.has(stem(w)));
  if (Object.hasOwn(SHORT, word)) return SHORT[word];
  if (word.length < 4 || known(word)) return word;
  const w = danish(word);
  if (known(w)) return w;
  // Two words written together (kartoffelbåd) are fine when both parts are known.
  for (let i = 3; i <= w.length - 3; i++) {
    const [a, b] = [w.slice(0, i), w.slice(i)];
    if (count.has(b) && (count.has(a) || (/[se]$/.test(a) && count.has(a.slice(0, -1)) && a.length > 3))) return word;
  }
  let best = word, least = Infinity;
  // "ae" can be æ, or just two swapped letters (knael → kanel), so both spellings get a try.
  for (const w of new Set([danish(word), word])) {
    const mine = letters(w), max = allowed(w.length);
    for (const { w: t, n, letters: theirs } of targets) {
      // Half a mistake is one letter for another, so it changes two of the letters at most.
      if (Math.abs(t.length - w.length) > max * 2 || bits(mine ^ theirs) > max * 4) continue;
      // People rarely get the first letter wrong; among equals the most used word wins.
      const x = misspelled(w, t, Math.min(max, least + 0.05)) + (t[0] === w[0] ? 0 : 0.5) - Math.min(n, 50) / 1000;
      if (x <= max && x < least) { least = x; best = t; }
    }
  }
  return best;
}
/** The query as it was probably meant: misspelled words put right, and compounds written apart joined (pop corn). "Små børn" is right as it is. */
export function respellQuery(q, spelling) {
  const fixed = q.normalize("NFC").replace(/[a-zæøåéü]+/gi, w => {
    const right = respell(w.toLowerCase(), spelling);
    return right === w.toLowerCase() ? w : right;
  });
  return fixed.replace(/([a-zæøåéü]{3,}) (?=([a-zæøåéü]{3,}))/gi, (pair, a, b) => (a.toLowerCase() !== "små" && spelling.count.has((a + b).toLowerCase()) ? a : pair));
}
/** Every text whose words count as known, the same in the browser and in scripts/. */
export const spellingTexts = (docs, pageDocs, { topics, offtopic, synonyms }) => [
  ...[...docs, ...pageDocs].flatMap(d => [d.title, d.text, d.quote || "", ...d.questions]),
  ...topics.map(t => t.title), ...offtopic, ...Object.entries(synonyms).flat(),
];

/** Keyword hits good enough to show as booklet pages: a page matching one word out of many is noise next to the guide. */
export function pageKeywords(index, q, synonyms) {
  const full = fullMatch(index, q);
  return rankScores(bm25(index, q, synonyms)).filter(r => r[1] / full >= PAGES.minKeyword);
}
export const PAGES = { shown: 3, minKeyword: 0.2, strict: 0.02, relevant: { maxGap: 0.05, minScore: 0.5 } };

/**
 * The results worth showing: close to the best few, or none when even the best is not about the query. Measuring from
 * the best few keeps one near-perfect match from hiding the other good answers.
 */
export function relevant(ranked, { maxGap, minScore } = SEMANTIC) {
  if (!ranked.length || ranked[0][1] < minScore) return [];
  const best = ranked.slice(0, 3);
  const level = best.reduce((sum, r) => sum + r[1], 0) / best.length;
  return ranked.filter(r => r[1] >= level - maxGap);
}
