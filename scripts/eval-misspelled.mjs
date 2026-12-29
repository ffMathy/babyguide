// Does the search survive misspellings, and does it leave correctly spelled words alone?
// eval-queries-misspelled.json was made by rewriting the other test questions with typical mistakes, without seeing the
// spelling code. "correct" holds searches with real words that look like food words (sove/sovs) and must not change.
// Usage: npm run eval-misspelled [-- --show]
import { readFile } from "node:fs/promises";
import { pipeline } from "@huggingface/transformers";
import { bm25, buildChunks, buildDocs, buildIndex, buildPageChunks, buildPageDocs, buildSpelling, pageKeywords, PAGES, rankScores, relevant, respellQuery, SEMANTIC, smartRank, spellingTexts, unpackVec } from "../assets/core.js";
import { loadData } from "./load-data.mjs";

const json = async path => JSON.parse(await readFile(new URL(path, import.meta.url), "utf8"));
const show = process.argv.includes("--show");
const D = await loadData(), synonyms = D.synonyms, docs = buildDocs(D), pageDocs = buildPageDocs(await json("../data/pages.json"));
const spelling = buildSpelling(spellingTexts(docs, pageDocs, D), await json("../data/words.json"));
const { misspelled, correct } = await json("./eval-queries-misspelled.json");

const changed = correct.filter(q => respellQuery(q, spelling) !== q);
console.log(`Rigtigt stavede søgninger, der blev ændret: ${changed.length} af ${correct.length}`);
for (const q of changed) console.log(`  ${q} → ${respellQuery(q, spelling)}`);
if (show) for (const { q, meant } of misspelled) console.log(`  ${q} → ${respellQuery(q, spelling)}   [${meant}]`);

const vecs = new Map((await json("../data/embeddings.json")).items.map(i => [i.id, unpackVec(i)]));
const extract = await pipeline("feature-extraction", SEMANTIC.model, { dtype: SEMANTIC.dtype, model_file_name: SEMANTIC.file });
const cache = new Map();
const embed = async q => { if (!cache.has(q)) cache.set(q, (await extract(SEMANTIC.query(q), { pooling: "mean", normalize: true })).data); return cache.get(q); };
const guide = { chunks: buildChunks(docs, D), index: buildIndex(docs), vecs, synonyms };
const pages = { chunks: buildPageChunks(pageDocs, D.offtopic), index: buildIndex(pageDocs), vecs, synonyms, strict: PAGES.strict };
const where = new Map(pageDocs.map(d => [d.id, `${d.sources[0].book}:${d.sources[0].page}`]));

const rows = [];
for (const [name, text] of [["stavet rigtigt", x => x.meant], ["stavet forkert, uden hjælp", x => x.q], ["stavet forkert, med hjælp", x => respellQuery(x.q, spelling)]])
  for (const set of ["pages", "guide"]) {
    const list = misspelled.filter(x => x.set === set);
    let smart1 = 0, smart3 = 0, plain3 = 0;
    for (const x of list) {
      const q = text(x), v = await embed(q), id = r => (set === "pages" ? where.get(r[0]) : r[0]);
      const top = (set === "pages" ? relevant(smartRank(q, v, pages), PAGES.relevant) : relevant(smartRank(q, v, guide))).slice(0, 3).map(id);
      const plain = (set === "pages" ? pageKeywords(pages.index, q, synonyms) : rankScores(bm25(guide.index, q, synonyms))).slice(0, 3).map(id);
      if (x.want.includes(top[0])) smart1++;
      if (top.some(t => x.want.includes(t))) smart3++;
      if (plain.some(t => x.want.includes(t))) plain3++;
      if (show && name.endsWith("med hjælp") && !top.some(t => x.want.includes(t))) console.log(`  ikke fundet (${set}): ${x.q} → ${q}`);
    }
    const pct = n => `${Math.round(100 * n / list.length)} %`;
    rows.push({ søgninger: name, søger_i: set === "pages" ? "hæfterne" : "guiden", antal: list.length, "smart nr. 1": pct(smart1), "smart top 3": pct(smart3), "almindelig top 3": pct(plain3) });
  }
console.table(rows);
