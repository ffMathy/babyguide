// Precompute item embeddings for the opt-in semantic search, with the same model the browser loads.
// Usage: npm run embeddings   (downloads the text model once, ~210 MB, into the transformers.js cache)
// The browser then only has to embed the query.
import { writeFile } from "node:fs/promises";
import { pipeline } from "@huggingface/transformers";
import { buildDocs, hash, packVec, SEMANTIC } from "../assets/core.js";
import { loadData } from "./load-data.mjs";

const D = await loadData();
const docs = buildDocs(D);
const extract = await pipeline("feature-extraction", SEMANTIC.model, { dtype: SEMANTIC.dtype });

const items = [];
for (const d of docs) {
  const text = SEMANTIC.doc(d);
  const out = await extract(text, { pooling: "mean", normalize: true });
  items.push({ id: d.id, h: hash(text), ...packVec(out.data) });
}
const file = { model: SEMANTIC.model, dtype: SEMANTIC.dtype, dim: (await extract("x", { pooling: "mean" })).dims.at(-1), items };
await writeFile(new URL("../data/embeddings.json", import.meta.url), JSON.stringify(file) + "\n");
console.log(`Wrote ${items.length} embeddings (${file.dim} dims) for ${SEMANTIC.model}`);
