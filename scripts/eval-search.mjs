// Compare search strategies and browser-runnable embedding models on this site's own content.
// The search was tuned on eval-queries, -heldout and -parents. eval-queries-blind.json was written by someone who had
// not seen the search or its questions, and only its totals were used. An empty "want" is a question the guide does
// not answer: "afvist" is how many of those get no results. "tom" is real questions that wrongly get none.
// Usage: npm run eval-search [modelId ...]   (default: the model used on the site)
// Downloads each model once into the transformers.js cache. Results are printed as a table.
import { readFile } from "node:fs/promises";
import { pipeline } from "@huggingface/transformers";
import { buildChunks, buildDocs, buildIndex, bm25, hash, rankScores, relevant, SEMANTIC, smartRank, unpackVec } from "../assets/core.js";
import { loadData } from "./load-data.mjs";

export const CANDIDATES = [
  { model: "Xenova/multilingual-e5-small", dtype: "q8", query: q => `query: ${q}`, doc: d => (d.title ? `passage: ${d.title}. ${d.text}` : `query: ${d.text}`) },
  { model: "Xenova/paraphrase-multilingual-MiniLM-L12-v2", dtype: "q8", query: q => q, doc: d => (d.title ? `${d.title}. ${d.text}` : d.text) },
  { model: "Xenova/multilingual-e5-base", dtype: "q8", query: q => `query: ${q}`, doc: d => (d.title ? `passage: ${d.title}. ${d.text}` : `query: ${d.text}`) },
  { model: "onnx-community/embeddinggemma-300m-ONNX", dtype: "q4", file: "model_no_gather", query: q => `task: search result | query: ${q}`, doc: SEMANTIC.doc },
  { model: "onnx-community/embeddinggemma-2-ONNX", dtype: "q4", query: q => `task: search result | query: ${q}`, doc: SEMANTIC.doc },
];

const D = await loadData();
const docs = buildDocs(D), chunks = buildChunks(docs, D), index = buildIndex(docs), synonyms = D.synonyms;
const ids = new Set(docs.map(d => d.id));
const sets = {};
for (const [name, file] of [["kendte", "eval-queries"], ["nye", "eval-queries-heldout"], ["forældre", "eval-queries-parents"], ["blind", "eval-queries-blind"]]) {
  sets[name] = JSON.parse(await readFile(new URL(`./${file}.json`, import.meta.url), "utf8"));
  for (const q of sets[name]) for (const w of q.want) if (!ids.has(w)) throw new Error(`Ukendt id i ${file}: ${w}`);
}

// What each part of the search adds. "kun punkter" embeds each point on its own, without topic heading.
const bare = docs.map(d => ({ id: d.id, size: "point", docs: [d.id], title: d.title, text: d.text }));
const plainIndex = buildIndex(docs.map(d => ({ ...d, questions: [] })));
const only = (...sizes) => chunks.filter(c => sizes.includes(c.size));
const STRATEGIES = {
  "kun punkter": { chunks: bare, topicWeight: 0, questionWeight: 0, keywordWeight: 0, index: plainIndex },
  "+ emner og udsagn": { chunks: only("point", "part", "topic"), questionWeight: 0, keywordWeight: 0, index: plainIndex },
  "+ nøgleord": { chunks: only("point", "part", "topic"), questionWeight: 0, index: plainIndex },
  "+ forældrespørgsmål (bruges på siden)": { chunks, index },
};

const rows = [];
function report(model, strategy, rankOf) {
  for (const [name, all] of Object.entries(sets)) {
    let h1 = 0, h3 = 0, mrr = 0, rec = 0, empty = 0;
    const queries = all.filter(q => q.want.length), none = all.filter(q => !q.want.length);
    for (const { q, want } of queries) {
      const top = rankOf(q).slice(0, 8), r = top.findIndex(id => want.includes(id));
      if (r === 0) h1++;
      if (r >= 0 && r < 3) h3++;
      if (r >= 0) mrr += 1 / (r + 1);
      if (!top.length) empty++;
      rec += want.filter(w => top.includes(w)).length / want.length;
    }
    const avg = v => (v / queries.length).toFixed(2);
    rows.push({ model, strategi: strategy, sæt: name, "hit@1": avg(h1), "hit@3": avg(h3), "MRR@8": avg(mrr), "recall@8": avg(rec),
      tom: empty, afvist: none.length ? `${none.filter(q => !rankOf(q.q).length).length}/${none.length}` : "" });
  }
}
report("–", "nøgleord (BM25) alene", q => rankScores(bm25(index, q, synonyms)).map(x => x[0]));

const pick = process.argv.slice(2);
const short = m => m.split("/")[1];
for (const c of CANDIDATES.filter(c => (pick.length ? pick : [SEMANTIC.model]).includes(c.model))) {
  let ex;
  try { ex = await pipeline("feature-extraction", c.model, { dtype: c.dtype, ...(c.file && { model_file_name: c.file }) }); }
  catch (e) { console.error(`${c.model}: ${e.message || e}`); continue; }
  const cache = new Map();
  if (c.model === SEMANTIC.model) { // reuse the vectors already built for the site
    const stored = new Map(JSON.parse(await readFile(new URL("../data/embeddings.json", import.meta.url), "utf8")).items.map(i => [i.id, i]));
    for (const x of chunks) if (stored.get(x.id)?.h === hash(c.doc(x))) cache.set(c.doc(x), unpackVec(stored.get(x.id)));
  }
  const embed = async t => { if (!cache.has(t)) cache.set(t, (await ex(t, { pooling: "mean", normalize: true })).data); return cache.get(t); };
  const queryVecs = new Map();
  for (const q of Object.values(sets).flat()) queryVecs.set(q.q, await embed(c.query(q.q)));
  for (const [name, opts] of Object.entries(STRATEGIES)) {
    const vecs = new Map();
    for (const x of opts.chunks) vecs.set(x.id, await embed(c.doc(x)));
    report(short(c.model), name, q => relevant(smartRank(q, queryVecs.get(q), { ...opts, vecs, synonyms })).map(x => x[0]));
  }
  await ex.dispose?.();
}
console.table(rows);
