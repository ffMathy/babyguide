// Precompute item embeddings for the smart search, with the same model the browser loads.
// Usage: npm run embeddings   (downloads the text model once, ~200 MB, into the transformers.js cache)
// The browser then only has to embed the query.
import { readFile, writeFile } from "node:fs/promises";
import { pipeline } from "@huggingface/transformers";
import { buildChunks, buildDocs, buildPageChunks, buildPageDocs, hash, packVec, SEMANTIC } from "../assets/core.js";
import { loadData } from "./load-data.mjs";

const D = await loadData();
const pages = JSON.parse(await readFile(new URL("../data/pages.json", import.meta.url), "utf8"));
// The same question can lead to both a point and a page; it needs only one vector.
const chunks = [...new Map([...buildChunks(buildDocs(D), D), ...buildPageChunks(buildPageDocs(pages), D.offtopic)].map(c => [c.id, c])).values()];
const extract = await pipeline("feature-extraction", SEMANTIC.model, { dtype: SEMANTIC.dtype, model_file_name: SEMANTIC.file });

// Texts that have not changed keep their vector, so a small correction takes seconds.
const OUT = new URL("../data/embeddings.json", import.meta.url);
const old = JSON.parse(await readFile(OUT, "utf8").catch(() => "{}"));
const kept = new Map(old.model === SEMANTIC.model && old.dtype === SEMANTIC.dtype ? old.items.map(i => [`${i.id} ${i.h}`, i]) : []);

const items = [];
for (const c of chunks) {
  const text = SEMANTIC.doc(c), same = kept.get(`${c.id} ${hash(text)}`);
  if (same) { items.push(same); continue; }
  const out = await extract(text, { pooling: "mean", normalize: true });
  items.push({ id: c.id, h: hash(text), ...packVec(out.data) });
}
const file = { model: SEMANTIC.model, dtype: SEMANTIC.dtype, dim: (await extract("x", { pooling: "mean" })).dims.at(-1), items };
await writeFile(OUT, JSON.stringify(file) + "\n");
console.log(`Wrote ${items.length} embeddings (${file.dim} dims) for ${SEMANTIC.model}`);
