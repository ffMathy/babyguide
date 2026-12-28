// Compare search strategies and browser-runnable embedding models on this site's own content.
// eval-queries.json was used when choosing model and strategy; eval-queries-heldout.json was written before tuning.
// Usage: npm run eval-search [modelId ...]   (default: the model used on the site)
// Downloads each model once into the transformers.js cache. Results are printed as a table.
import { readFile } from "node:fs/promises";
import { pipeline } from "@huggingface/transformers";
import { buildChunks, buildDocs, buildIndex, bm25, rankScores, SEMANTIC, smartRank } from "../assets/core.js";
import { loadData } from "./load-data.mjs";

export const CANDIDATES = [
  { model: "Xenova/multilingual-e5-small", dtype: "q8", query: q => `query: ${q}`, doc: d => `passage: ${d.title}. ${d.text}` },
  { model: "Xenova/paraphrase-multilingual-MiniLM-L12-v2", dtype: "q8", query: q => q, doc: d => `${d.title}. ${d.text}` },
  { model: "Xenova/multilingual-e5-base", dtype: "q8", query: q => `query: ${q}`, doc: d => `passage: ${d.title}. ${d.text}` },
  { model: "onnx-community/embeddinggemma-300m-ONNX", dtype: "q4", file: "model_no_gather", query: q => `task: search result | query: ${q}`, doc: d => `title: ${d.title} | text: ${d.text}` },
  { model: "onnx-community/embeddinggemma-2-ONNX", dtype: "q4", query: q => `task: search result | query: ${q}`, doc: d => `title: ${d.title} | text: ${d.text}` },
];

const D = await loadData();
const docs = buildDocs(D), chunks = buildChunks(docs, D.topics), index = buildIndex(docs), synonyms = D.synonyms;
const ids = new Set(docs.map(d => d.id));
const sets = {};
for (const [name, file] of [["kendte", "eval-queries"], ["nye", "eval-queries-heldout"]]) {
  sets[name] = JSON.parse(await readFile(new URL(`./${file}.json`, import.meta.url), "utf8"));
  for (const q of sets[name]) for (const w of q.want) if (!ids.has(w)) throw new Error(`Ukendt id i ${file}: ${w}`);
}

// What each part of the search adds. "kun punkter" embeds each point on its own, without topic heading.
const bare = docs.map(d => ({ id: d.id, size: "point", docs: [d.id], title: d.title, text: d.text }));
const STRATEGIES = {
  "kun punkter": { chunks: bare, topicWeight: 0, keywordWeight: 0 },
  "+ emneoverskrift": { chunks: chunks.filter(c => c.size === "point"), topicWeight: 0, keywordWeight: 0 },
  "+ enkelte udsagn": { chunks: chunks.filter(c => c.size !== "topic"), topicWeight: 0, keywordWeight: 0 },
  "+ emneafsnit": { chunks, keywordWeight: 0 },
  "+ nøgleord (bruges på siden)": { chunks },
};

const rows = [];
function report(model, strategy, rankOf) {
  const row = { model, strategi: strategy };
  for (const [name, queries] of Object.entries(sets)) {
    let h1 = 0, h3 = 0, mrr = 0, rec = 0;
    for (const { q, want } of queries) {
      const top = rankOf(q).slice(0, 8), r = top.findIndex(id => want.includes(id));
      if (r === 0) h1++;
      if (r >= 0 && r < 3) h3++;
      if (r >= 0) mrr += 1 / (r + 1);
      rec += want.filter(w => top.includes(w)).length / want.length;
    }
    for (const [k, v] of Object.entries({ "hit@1": h1, "hit@3": h3, "MRR@8": mrr, "recall@8": rec })) row[`${name} ${k}`] = (v / queries.length).toFixed(2);
  }
  rows.push(row);
}
report("–", "nøgleord (BM25) alene", q => rankScores(bm25(index, q, synonyms)).map(x => x[0]));

const pick = process.argv.slice(2);
const short = m => m.split("/")[1];
for (const c of CANDIDATES.filter(c => (pick.length ? pick : [SEMANTIC.model]).includes(c.model))) {
  let ex;
  try { ex = await pipeline("feature-extraction", c.model, { dtype: c.dtype, ...(c.file && { model_file_name: c.file }) }); }
  catch (e) { console.error(`${c.model}: ${e.message || e}`); continue; }
  const cache = new Map();
  const embed = async t => { if (!cache.has(t)) cache.set(t, (await ex(t, { pooling: "mean", normalize: true })).data); return cache.get(t); };
  const queryVecs = new Map();
  for (const q of Object.values(sets).flat()) queryVecs.set(q.q, await embed(c.query(q.q)));
  for (const [name, opts] of Object.entries(STRATEGIES)) {
    const vecs = new Map();
    for (const x of opts.chunks) vecs.set(x.id, await embed(c.doc(x)));
    report(short(c.model), name, q => smartRank(q, queryVecs.get(q), { ...opts, vecs, index, synonyms }).map(x => x[0]));
  }
  await ex.dispose?.();
}
console.table(rows);
