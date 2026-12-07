import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { DATA_FILES } from "../assets/core.js";

export const ROOT = fileURLToPath(new URL("..", import.meta.url));

export async function loadData() {
  const D = {};
  for (const f of DATA_FILES) D[f] = JSON.parse(await readFile(new URL(`../data/${f}.json`, import.meta.url), "utf8"));
  return D;
}
