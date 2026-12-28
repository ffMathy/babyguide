// How well the search finds the right booklet page. eval-queries-pages.json was written from the booklets alone, by
// someone who had not seen data/pages.json. An empty "want" is a question the booklets do not answer.
// Usage: npm run eval-pages   (run npm run embeddings first)
import { readFile } from "node:fs/promises";
import { pipeline } from "@huggingface/transformers";
import { buildIndex, buildPageChunks, buildPageDocs, pageKeywords, PAGES, relevant, SEMANTIC, smartRank, unpackVec } from "../assets/core.js";
import { loadData } from "./load-data.mjs";

const json = async path => JSON.parse(await readFile(new URL(path, import.meta.url), "utf8"));
const D = await loadData(), synonyms = D.synonyms;
const docs = buildPageDocs(await json("../data/pages.json")), chunks = buildPageChunks(docs, D.offtopic), index = buildIndex(docs);
const vecs = new Map((await json("../data/embeddings.json")).items.map(i => [i.id, unpackVec(i)]));
const where = new Map(docs.map(d => [d.id, `${d.sources[0].book}:${d.sources[0].page}`]));
const queries = await json("./eval-queries-pages.json");
const extract = await pipeline("feature-extraction", SEMANTIC.model, { dtype: SEMANTIC.dtype, model_file_name: SEMANTIC.file });
const qv = new Map();
for (const { q } of queries) qv.set(q, (await extract(SEMANTIC.query(q), { pooling: "mean", normalize: true })).data);

const rows = [], show = process.argv.includes("--misses");
function report(name, rank) {
  const real = queries.filter(q => q.want.length), none = queries.filter(q => !q.want.length);
  let h1 = 0, h3 = 0, empty = 0;
  for (const { q, want } of real) {
    const top = rank(q).slice(0, PAGES.shown).map(r => where.get(r[0])), at = top.findIndex(p => want.includes(p));
    if (at === 0) h1++;
    if (at >= 0) h3++;
    if (!top.length) empty++;
    if (show && at < 0) console.log(name, "|", q, "|", want.join(" "), "|", top.join(" "));
  }
  rows.push({ søgning: name, "hit@1": (h1 / real.length).toFixed(2), "hit@3": (h3 / real.length).toFixed(2), tom: empty,
    afvist: `${none.filter(q => !rank(q.q).length).length}/${none.length}` });
}
const smart = opts => q => relevant(smartRank(q, qv.get(q), { chunks, vecs, index, synonyms, ...opts }), PAGES.relevant);
report("almindelig", q => pageKeywords(index, q, synonyms));
report("smart (bruges på siden)", smart({ strict: PAGES.strict }));
report("smart uden ekstra afvisning", smart({}));
console.table(rows);
