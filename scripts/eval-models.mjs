// Compare browser-runnable embedding models on this site's own content with Danish (and some English) queries.
// Usage: node scripts/eval-models.mjs [modelId ...]
// Downloads each model once into the transformers.js cache. Results are printed as a table.
import { readFile } from "node:fs/promises";
import { pipeline } from "@huggingface/transformers";
import { buildDocs, buildIndex, bm25, mergeScores } from "../assets/core.js";
import { loadData } from "./load-data.mjs";

export const CANDIDATES = [
  { model: "Xenova/multilingual-e5-small", dtype: "q8", query: q => `query: ${q}`, doc: d => `passage: ${d.title}. ${d.text}` },
  { model: "Xenova/paraphrase-multilingual-MiniLM-L12-v2", dtype: "q8", query: q => q, doc: d => `${d.title}. ${d.text}` },
  { model: "Xenova/multilingual-e5-base", dtype: "q8", query: q => `query: ${q}`, doc: d => `passage: ${d.title}. ${d.text}` },
  { model: "onnx-community/embeddinggemma-300m-ONNX", dtype: "q4", query: q => `task: search result | query: ${q}`, doc: d => `title: ${d.title} | text: ${d.text}` },
  { model: "onnx-community/embeddinggemma-2-ONNX", dtype: "q4", query: q => `task: search result | query: ${q}`, doc: d => `title: ${d.title} | text: ${d.text}` },
];

const D = await loadData();
const docs = buildDocs(D);
const index = buildIndex(docs);
const queries = JSON.parse(await readFile(new URL("./eval-queries.json", import.meta.url), "utf8"));
const ids = new Set(docs.map(d => d.id));
for (const q of queries) for (const w of q.want) if (!ids.has(w)) throw new Error(`Ukendt id i eval: ${w}`);

function score(rankings) {
  let h1 = 0, h3 = 0, mrr = 0;
  rankings.forEach((ranked, i) => {
    const want = new Set(queries[i].want);
    const r = ranked.slice(0, 10).findIndex(id => want.has(id));
    if (r === 0) h1++;
    if (r >= 0 && r < 3) h3++;
    if (r >= 0) mrr += 1 / (r + 1);
  });
  const n = rankings.length;
  return { "hit@1": (h1 / n).toFixed(2), "hit@3": (h3 / n).toFixed(2), "MRR@10": (mrr / n).toFixed(3) };
}

const kwOnly = queries.map(q => mergeScores(bm25(index, q.q, D.synonyms), null).map(x => x[0]));
const rows = [{ model: "nøgleord (BM25) alene", ...score(kwOnly) }];

const pick = process.argv.slice(2);
for (const c of CANDIDATES.filter(c => !pick.length || pick.includes(c.model))) {
  let ex;
  try { ex = await pipeline("feature-extraction", c.model, { dtype: c.dtype }); }
  catch (e) { rows.push({ model: c.model, error: String(e.message || e).slice(0, 80) }); continue; }
  const embed = async t => (await ex(t, { pooling: "mean", normalize: true })).data;
  const dv = [];
  for (const d of docs) dv.push(await embed(c.doc(d)));
  const semRank = [], merged = [];
  let ms = 0;
  for (const q of queries) {
    const t0 = performance.now();
    const v = await embed(c.query(q.q));
    ms += performance.now() - t0;
    const sem = new Map(docs.map((d, i) => [d.id, dv[i].reduce((s, x, j) => s + x * v[j], 0)]));
    semRank.push([...sem].sort((a, b) => b[1] - a[1]).map(x => x[0]));
    merged.push(mergeScores(bm25(index, q.q, D.synonyms), sem).map(x => x[0]));
  }
  const s = score(semRank), m = score(merged);
  rows.push({ model: `${c.model} (${c.dtype})`, "sem hit@1": s["hit@1"], "sem hit@3": s["hit@3"], "sem MRR": s["MRR@10"],
    "+BM25 hit@1": m["hit@1"], "+BM25 hit@3": m["hit@3"], "+BM25 MRR": m["MRR@10"], "ms/query (Node CPU)": Math.round(ms / queries.length) });
  await ex.dispose?.();
}
console.table(rows);
