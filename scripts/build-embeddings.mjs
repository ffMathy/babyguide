// Precompute item embeddings for the smart search, with the same model the browser loads.
// Usage: npm run embeddings   (downloads the text model once, ~200 MB, into the transformers.js cache)
// The browser then only has to embed the query.
import { writeFile } from "node:fs/promises";
import { pipeline } from "@huggingface/transformers";
import { buildChunks, buildDocs, hash, packVec, SEMANTIC } from "../assets/core.js";
import { loadData } from "./load-data.mjs";

const D = await loadData();
const chunks = buildChunks(buildDocs(D), D.topics);
const extract = await pipeline("feature-extraction", SEMANTIC.model, { dtype: SEMANTIC.dtype, model_file_name: SEMANTIC.file });

const items = [];
for (const c of chunks) {
  const text = SEMANTIC.doc(c);
  const out = await extract(text, { pooling: "mean", normalize: true });
  items.push({ id: c.id, h: hash(text), ...packVec(out.data) });
}
const file = { model: SEMANTIC.model, dtype: SEMANTIC.dtype, dim: (await extract("x", { pooling: "mean" })).dims.at(-1), items };
await writeFile(new URL("../data/embeddings.json", import.meta.url), JSON.stringify(file) + "\n");
console.log(`Wrote ${items.length} embeddings (${file.dim} dims) for ${SEMANTIC.model}`);
