// Runs the search model off the main thread, so typing stays smooth on devices without a graphics chip.
// One worker is one attempt on one device: a failed webgpu start also breaks wasm in the same copy of the library.
import { SEMANTIC, dot } from "./core.js";

let extract;
const run = async text => (await extract(text, { pooling: "mean", normalize: true })).data;

async function start({ device, text, vec }) {
  // navigator.gpu can exist without a usable graphics chip.
  if (device === "webgpu" && !(await navigator.gpu?.requestAdapter())) throw new Error("ingen grafikchip");
  const { pipeline, env } = await import(SEMANTIC.lib);
  env.allowLocalModels = false;
  extract = await pipeline("feature-extraction", SEMANTIC.model, { dtype: SEMANTIC.dtype, model_file_name: SEMANTIC.file, device });
  // Some graphics drivers run the model but compute nonsense: check against a vector we know.
  const match = dot(await run(text), vec);
  if (!(match > 0.95)) throw new Error(`forkert resultat (${match})`);
}

self.onmessage = async ({ data }) => {
  try {
    if (data.start) { await start(data.start); postMessage({ ready: true }); }
    else postMessage({ vec: await run(SEMANTIC.query(data.query)) });
  } catch (err) { postMessage({ error: String(err?.message || err) }); }
};
