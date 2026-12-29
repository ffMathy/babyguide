// Build data/words.json: real Danish and English words that the spelling help would otherwise "correct" into one of the
// guide's own words (skole → skåle). Needed after adding many new words to data/. Takes a few minutes.
// Usage: npm run words -- <word list> [word list ...]   (one word per line; see README for how to get the lists)
import { readFile, writeFile } from "node:fs/promises";
import { availableParallelism } from "node:os";
import { fileURLToPath } from "node:url";
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
import { buildDocs, buildPageDocs, buildSpelling, respell, spellingTexts } from "../assets/core.js";
import { loadData } from "./load-data.mjs";

// Rare words that a parent searching here has almost certainly misspelled (nødder, avocado, brød).
const MISSPELLED_HERE = new Set(["nøder", "avokado", "brod"]);

if (isMainThread) {
  const lists = await Promise.all(process.argv.slice(2).map(f => readFile(f, "utf8")));
  if (!lists.length) { console.error("Angiv mindst én ordliste, se README"); process.exit(1); }
  const words = [...new Set(lists.join("\n").split(/\s+/))].filter(w => /^[a-zæøåé]{4,11}$/.test(w));
  const n = availableParallelism();
  const parts = await Promise.all(Array.from({ length: n }, (_, k) => new Promise((done, fail) => {
    new Worker(fileURLToPath(import.meta.url), { workerData: words.filter((_, i) => i % n === k) }).once("message", done).once("error", fail);
  })));
  const real = parts.flat().filter(w => !MISSPELLED_HERE.has(w)).sort();
  await writeFile(new URL("../data/words.json", import.meta.url), JSON.stringify(real) + "\n");
  console.log(`${real.length} af ${words.length} ord skal beskyttes`);
} else {
  const D = await loadData();
  const pages = JSON.parse(await readFile(new URL("../data/pages.json", import.meta.url), "utf8"));
  const spelling = buildSpelling(spellingTexts(buildDocs(D), buildPageDocs(pages), D));
  parentPort.postMessage(workerData.filter(w => respell(w, spelling) !== w));
}
