// Validate data/*.json: every item has at least one source, every reference points at a real book and page,
// and data/embeddings.json matches the current texts. Run: npm run check-data
import { readFile } from "node:fs/promises";
import { buildChunks, buildDocs, buildPageChunks, buildPageDocs, hash, pdfPage, SEMANTIC } from "../assets/core.js";
import { loadData } from "./load-data.mjs";

const D = await loadData();
const pages = JSON.parse(await readFile(new URL("../data/pages.json", import.meta.url), "utf8"));
const errors = [], warnings = [];
// Page counts of the PDF files – a reference past the end is a typo.
const LAST_PDF_PAGE = { mts: 113, mtb: 19, sb: 138, hb: 152 };

function checkRefs(where, refs, { needBook = true } = {}) {
  if (!Array.isArray(refs) || !refs.length) { errors.push(`${where}: ingen kilder`); return; }
  if (needBook && !refs.some(r => r.book)) errors.push(`${where}: mindst én kilde skal være fra hæfterne`);
  for (const r of refs) {
    if (r.url) {
      if (!/^https:\/\/(www\.)?(sundhed\.dk|sst\.dk)\//.test(r.url)) errors.push(`${where}: ekstern kilde uden for sundhed.dk/sst.dk: ${r.url}`);
      if (!r.label) errors.push(`${where}: ekstern kilde uden tekst`);
      continue;
    }
    if (!D.sources.books[r.book]) { errors.push(`${where}: ukendt hæfte "${r.book}"`); continue; }
    if (D.sources.books[r.book].spreads && !/^\d+–\d+$/.test(String(r.page))) errors.push(`${where}: ${r.book} skal angive opslag som "10–11"`);
    const p = pdfPage(r, D.sources);
    if (!(p >= 1 && p <= LAST_PDF_PAGE[r.book])) errors.push(`${where}: side ${r.page} findes ikke i ${r.book}`);
  }
}

const ids = new Set();
const uniq = (kind, id) => { if (ids.has(`${kind}:${id}`)) errors.push(`dobbelt id ${kind}:${id}`); ids.add(`${kind}:${id}`); };
for (const s of D.skills) { uniq("skill", s.id); checkRefs(`skill ${s.id}`, s.sources); }
const skillIds = new Set(D.skills.map(s => s.id));
for (const r of D.rules) {
  uniq("rule", r.id); checkRefs(`rule ${r.id}`, r.sources);
  for (const n of r.needs) if (!skillIds.has(n)) errors.push(`rule ${r.id}: ukendt færdighed ${n}`);
  if (r.max != null && r.max <= r.min) errors.push(`rule ${r.id}: max <= min`);
}
for (const x of D.avoid) { uniq("avoid", x.id); checkRefs(`avoid ${x.id}`, x.sources); }
for (const d of D.daily) {
  d.ranges.forEach((r, i) => checkRefs(`daily ${d.key}[${i}]`, r.sources));
  for (let i = 1; i < d.ranges.length; i++) if (d.ranges[i].from !== d.ranges[i - 1].to) errors.push(`daily ${d.key}: hul eller overlap ved ${d.ranges[i].from}`);
}
for (const p of D.phases) {
  uniq("phase", p.id);
  p.can.forEach((c, i) => checkRefs(`phase ${p.id} can[${i}]`, c.sources));
  checkRefs(`phase ${p.id} dag`, p.daySources);
}
for (const d of D.disagreements) {
  uniq("dis", d.id);
  d.positions.forEach(p => checkRefs(`dis ${d.id} (${p.who})`, p.sources));
  if (d.official && !D.sources.external[d.official.ref]) errors.push(`dis ${d.id}: ukendt officiel kilde ${d.official.ref}`);
}
checkRefs("bands", D.bands.source);
for (const r of D.bands.rows) checkRefs(`bands ${r.name}`, r.sources);

// Gender-neutral wording.
const all = JSON.stringify([D, pages]);
for (const w of [" hun ", " han ", " hende ", " ham ", " hendes ", " hans "]) if (all.toLowerCase().includes(w)) errors.push(`kønnet ord fundet: "${w.trim()}"`);

// Search topics: every point belongs to at least one, and every reference exists.
const docs = buildDocs(D), docIds = new Set(docs.map(d => d.id)), covered = new Set();
let topicsOk = true;
for (const t of D.topics) {
  uniq("topic", t.id);
  for (const id of t.items) if (docIds.has(id)) covered.add(id); else { topicsOk = false; errors.push(`topic ${t.id}: ukendt punkt ${id}`); }
}
for (const id of docIds) if (!covered.has(id)) errors.push(`${id} mangler et emne i topics.json`);

// Parent questions: every point has some, and no question points two ways.
for (const id of Object.keys(D.questions)) if (!docIds.has(id)) errors.push(`questions.json: ukendt punkt ${id}`);
for (const id of docIds) if (!D.questions[id]?.length) errors.push(`${id} mangler spørgsmål i questions.json`);
for (const q of [...Object.values(D.questions).flat(), ...D.offtopic]) uniq("spørgsmål", q);

// Booklet pages: own words, a real page, and quotes kept short: at most 15 words, and one per printed page.
const pageDocs = buildPageDocs(pages), quotes = new Map();
for (const [i, p] of pages.entries()) {
  const where = `pages ${p.book} ${p.page} "${p.title}"`;
  uniq("side", pageDocs[i].id);
  checkRefs(where, pageDocs[i].sources);
  if (!p.text || !p.questions?.length) errors.push(`${where}: mangler tekst eller spørgsmål`);
  if (!p.quote) continue;
  if (p.quote.trim().split(/\s+/).length > 15) errors.push(`${where}: citatet er længere end 15 ord`);
  const at = `${p.book} ${p.page}`, max = D.sources.books[p.book]?.spreads ? 2 : 1; // a spread is two printed pages
  quotes.set(at, (quotes.get(at) || 0) + 1);
  if (quotes.get(at) > max) errors.push(`${where}: mere end ét citat pr. trykt side`);
}

// Spelling help: the protected words, and the plain rule that the guide's own words are never "corrected".
const words = JSON.parse(await readFile(new URL("../data/words.json", import.meta.url), "utf8"));
if (words.length < 1000 || words.some(w => !/^[a-zæøåé]{4,}$/.test(w))) errors.push("words.json ser forkert ud – kør npm run words");

// Embeddings in sync with the texts.
const emb = JSON.parse(await readFile(new URL("../data/embeddings.json", import.meta.url), "utf8"));
if (emb.model !== SEMANTIC.model || emb.dtype !== SEMANTIC.dtype) errors.push("embeddings.json er bygget med en anden model – kør npm run embeddings");
const have = new Map(emb.items.map(i => [i.id, i.h]));
const stale = [...(topicsOk ? buildChunks(docs, D) : []), ...buildPageChunks(pageDocs, D.offtopic)].filter(c => have.get(c.id) !== hash(SEMANTIC.doc(c))).map(c => c.id);
if (stale.length) warnings.push(`${stale.length} søgetekster mangler eller har forældede embeddings (${stale.slice(0, 5).join(", ")}…) – kør npm run embeddings`);

for (const w of warnings) console.warn(`ADVARSEL: ${w}`);
if (errors.length) { for (const e of errors) console.error(`FEJL: ${e}`); process.exit(1); }
console.log(`Data OK: ${D.skills.length} færdigheder, ${D.rules.length} trin, ${D.avoid.length} advarsler, ${D.phases.length} faser, ${D.disagreements.length} uenigheder, ${pages.length} emner i hæfterne.`);
