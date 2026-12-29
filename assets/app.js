// Fra mælk til familiens mad – browser app. No backend, no tracking: state lives in localStorage only.
import {
  DATA_FILES, pdfUrl, refLabel, mdr, ageOf, ageText, classify, rangeFor, buildDocs,
  buildChunks, SEMANTIC, unpackVec, hash, stem, buildIndex, queryTerms, bm25, rankScores, relevant, smartRank,
  PAGES, buildPageDocs, buildPageChunks, pageKeywords, buildSpelling, respellQuery, spellingTexts,
} from "./core.js";

const $ = s => document.querySelector(s);
const KEY = { dob: "fmtfm.dob", skills: "fmtfm.skills" };
const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { /* private mode */ } },
};

let D, docs, chunks, index;
const state = { f: null, checked: new Set() };

/* ---------- source chips ---------- */

function chip(ref) {
  if (ref.url) // not from the booklets: always labelled
    return `<a class="src ext" href="${esc(ref.url)}" target="_blank" rel="noopener"><span class="tag">Ikke fra hæfterne</span>${esc(ref.label)}</a>`;
  const b = D.sources.books[ref.book];
  return `<a class="src" href="${esc(pdfUrl(ref, D.sources))}" target="_blank" rel="noopener" data-book="${ref.book}"
    title="${esc(`${b.title}, s. ${ref.page} (åbner PDF'en i en ny fane)`)}">${esc(refLabel(ref, D.sources))}</a>`;
}
const chips = refs => `<div class="srcs">${refs.map(chip).join("")}</div>`;
const extRef = id => ({ ...D.sources.external[id], label: `${D.sources.external[id].label} ↗` });

/* ---------- age ---------- */

function setAge() {
  const a = ageOf($("#dob").value);
  $("#age").textContent = ageText(a);
  state.f = a && !a.unborn ? a.f : null;
}

/* ---------- ruler ---------- */

// Two linear ranges instead of one squeezed axis, so nothing has to scroll sideways on a phone.
const RANGES = [
  { lo: 4, hi: 12, ticks: [[4, "4"], [5, "5"], [6, "6"], [7, "7"], [8, "8"], [9, "9"], [10, "10"], [11, "11"], [12, "1 år"]] },
  { lo: 12, hi: 36, ticks: [[12, "1 år"], [18, "1½"], [24, "2 år"], [30, "2½"], [36, "3 år"]] },
];
let range = null; // null = follow the child's age
const curRange = () => range ?? (state.f != null && state.f >= 12 ? 1 : 0);
const inSeg = (f, [a, b]) => f != null && f >= a && f < b;

function renderRuler() {
  const f = state.f, ri = curRange(), { lo, hi, ticks } = RANGES[ri], on = [];
  const X = m => ((Math.min(Math.max(m, lo), hi) - lo) / (hi - lo)) * 100;
  for (const b of document.querySelectorAll("#range button")) b.setAttribute("aria-pressed", String(+b.dataset.range === ri));
  const showNow = f != null && f >= lo && f <= hi;
  const axis = `<div class="rl axisrow" aria-hidden="true"><span class="axis track" style="background:none">${ticks.map(([m, t]) => `<span style="left:${X(m)}%">${t}</span>`).join("")}</span></div>`;
  const rows = D.bands.rows.filter(r => r.segs.some(([a, b]) => a < hi && b > lo) || (r.more && hi === 36)).map((r, i) => {
    const last = r.segs.length - 1;
    const active = r.segs.some(s => inSeg(f, s)) || (r.more && f >= 36);
    if (active) on.push(r.name);
    const bars = r.segs.filter(([a, b]) => a < hi && b > lo).map(([a, b, dashed]) => {
      const j = r.segs.findIndex(s => s[0] === a && s[1] === b);
      const cls = ["bar", dashed && "soon", (inSeg(f, [a, b]) || (j === last && r.more && f >= 36)) && "on", j === last && r.more && hi === 36 && "more"];
      return `<span class="${cls.filter(Boolean).join(" ")}" style="left:${X(a)}%;width:${X(b) - X(a)}%"></span>`;
    }).join("");
    const start = r.segs[0][0];
    const pill = f == null ? "" : active ? `<span class="pill on">Passer nu</span>`
      : start > f ? `<span class="pill soon">Fra ca. ${mdr(Math.round(start))}</span>` : `<span class="pill">Slut i skemaet</span>`;
    return `<div class="rl${active ? " on" : ""}"><span class="nm" id="rl${i}">${esc(r.name)}</span>
      <span class="track" role="img" aria-labelledby="rl${i}">${bars}${showNow ? `<span class="nowl" style="left:${X(f)}%"></span>` : ""}</span>${pill}
      <div class="rsrc">${r.note ? `<p class="rowhint">${esc(r.note)}</p>` : ""}${r.sources.map(chip).join("")}</div></div>`;
  }).join("");
  $("#rows").innerHTML = axis + rows;
  $("#chart-src").innerHTML = D.bands.source.map(chip).join("");

  const sum = $("#rsum");
  if (f == null) sum.textContent = "Indtast barnets fødselsdato for at se, hvor barnet er på linealen.";
  else if (f < 4) sum.textContent = `Barnet er ${mdr(Math.floor(f))} – linealen starter ved 4 måneder.`;
  else sum.textContent = `Passer til barnets alder nu: ${on.join(", ")}.`;
}
$("#range").addEventListener("click", e => {
  const b = e.target.closest("button[data-range]");
  if (!b) return;
  range = +b.dataset.range;
  renderRuler();
});

/* ---------- section menu ---------- */

const navLinks = [...document.querySelectorAll(".secnav a")];
const navTargets = navLinks.map(a => document.querySelector(a.hash));
let spyQueued = false;
function spy() {
  spyQueued = false;
  let cur = -1;
  navTargets.forEach((t, i) => { if (t && t.getBoundingClientRect().top <= 90) cur = i; });
  navLinks.forEach((a, i) => a.setAttribute("aria-current", String(i === cur)));
}
addEventListener("scroll", () => { if (!spyQueued) { spyQueued = true; requestAnimationFrame(spy); } }, { passive: true });

/* ---------- skills ---------- */

function renderSkills() {
  $("#skills").innerHTML = D.skills.map(s => `<div class="skw">
    <button class="sk" type="button" data-id="${s.id}" aria-pressed="${state.checked.has(s.id)}">
      <span class="bx" aria-hidden="true">${state.checked.has(s.id) ? "✓" : ""}</span>
      <span>${esc(s.text)}<small>Typisk ${esc(s.typText)}</small></span>
    </button>${chips(s.sources)}</div>`).join("");
}
function savedNote(restored = false) {
  const n = state.checked.size;
  $("#saved").textContent = !n ? "Ingen kryds gemt." : restored
    ? `${n} kryds hentet fra sidste gang (gemt på denne enhed).`
    : `${n} kryds gemt på denne enhed – de huskes til næste gang.`;
}
function saveSkills() {
  store.set(KEY.skills, state.checked.size ? JSON.stringify([...state.checked]) : null);
  savedNote();
}

$("#skills").addEventListener("click", e => {
  const b = e.target.closest(".sk");
  if (!b) return;
  const id = b.dataset.id;
  state.checked.has(id) ? state.checked.delete(id) : state.checked.add(id);
  saveSkills();
  b.setAttribute("aria-pressed", state.checked.has(id));
  b.querySelector(".bx").textContent = state.checked.has(id) ? "✓" : "";
  renderSuggestions();
});
$("#typical").addEventListener("click", () => {
  if (state.f == null) { $("#dob").focus(); return; }
  state.checked = new Set(D.skills.filter(s => s.typ <= state.f).map(s => s.id));
  saveSkills(); renderSkills(); renderSuggestions();
});
$("#clear").addEventListener("click", () => { state.checked.clear(); saveSkills(); renderSkills(); renderSuggestions(); });

/* ---------- suggestions ---------- */

const skillShort = id => D.skills.find(s => s.id === id)?.short || id;
const item = (text, sources, extra = "") => `<div class="it"><p>${esc(text)}</p>${extra}${chips(sources)}</div>`;
const flag = r => (r.flag ? `<div class="flag">Kilderne er uenige: ${esc(r.flag)}</div>` : "");
const empty = t => `<p class="muted">${t}</p>`;

function renderSuggestions() {
  const f = state.f;
  if (f == null) {
    const msg = empty("Indtast barnets fødselsdato øverst på siden for at se forslag.");
    $("#now-list").innerHTML = msg; $("#next-list").innerHTML = ""; $("#past-list").innerHTML = "";
    renderAvoid(); renderDaily(); return;
  }
  const { now, next, past } = classify(D.rules, f, state.checked);
  $("#now-list").innerHTML = now.length ? now.map(r => item(r.text, r.sources, flag(r))).join("")
    : empty(f < 4 ? "Barnet er under 4 måneder, så der er ikke noget fra listen at prøve endnu. Se næste skridt." : "Intet lige nu – se næste skridt.");
  $("#next-list").innerHTML = next.length ? next.map(r => {
    const wait = [];
    if (r.min > f) wait.push(`ca. ${mdr(r.min)}`);
    if (r.miss.length) wait.push(`at barnet ${r.miss.map(skillShort).join(" og ")}`);
    return item(r.text, r.sources, `<div class="need">Venter på: ${esc(wait.join(" og "))}</div>${flag(r)}`);
  }).join("") : empty("Ingen nye trin de næste måneder.");
  $("#past-list").innerHTML = past.length ? past.map(r => item(r.text, r.sources)).join("") : empty("Ingen endnu.");
  renderAvoid(); renderDaily();
}

function renderAvoid() {
  const f = state.f;
  const list = D.avoid.filter(x => f == null || f < x.to);
  $("#avoid").innerHTML = list.map(x => item(x.text, x.sources,
    `<div class="need">${x.ageText ? esc(x.ageText) : x.to >= 72 ? "Gælder også for større børn" : `Til ca. ${mdr(x.to)}`}</div>${flag(x)}`)).join("");
}

function renderDaily() {
  const f = state.f;
  if (f == null) { $("#daily").innerHTML = empty("Indtast fødselsdato for at se rådene for barnets alder."); return; }
  $("#daily").innerHTML = `<dl class="kv">${D.daily.map(d => {
    const r = rangeFor(d.ranges, f);
    return r ? `<dt>${esc(d.key)}</dt><dd>${esc(r.text)}${chips(r.sources)}</dd>` : "";
  }).join("")}</dl>`;
}

/* ---------- phases (ARIA tabs) ---------- */

let tab = 0;
const phaseFor = f => Math.max(0, D.phases.findLastIndex(p => f != null && f >= p.from));

function renderTabs() {
  const cur = state.f == null ? -1 : phaseFor(state.f);
  $("#tabs").innerHTML = D.phases.map((p, i) => `<button class="tab" role="tab" id="tab-${p.id}" aria-controls="phase"
    aria-selected="${i === tab}" tabindex="${i === tab ? 0 : -1}">${esc(p.name)}${i === cur ? '<span class="you">nu</span>' : ""}</button>`).join("");
  const p = D.phases[tab];
  $("#phase").setAttribute("aria-labelledby", `tab-${p.id}`);
  $("#phase").innerHTML = `<div><h3>Typisk kan barnet</h3><ul>${p.can.map(c => `<li>${esc(c.text)}${chips(c.sources)}</li>`).join("")}</ul></div>
    <div><h3>Forslag til en dag</h3><table class="stack"><thead><tr><th scope="col">Hvornår</th><th scope="col">Hvad</th></tr></thead>
    <tbody>${p.day.map(([w, t]) => `<tr><td>${esc(w)}</td><td>${esc(t)}</td></tr>`).join("")}</tbody></table>
    ${p.dayNote ? `<div class="flag">${esc(p.dayNote)}</div>` : ""}${chips(p.daySources)}</div>`;
}
function selectTab(i, focus) {
  tab = (i + D.phases.length) % D.phases.length;
  renderTabs();
  if (focus) $(`#tab-${D.phases[tab].id}`).focus();
}
$("#tabs").addEventListener("click", e => {
  const b = e.target.closest(".tab");
  if (b) selectTab([...b.parentNode.children].indexOf(b));
});
$("#tabs").addEventListener("keydown", e => {
  const k = { ArrowRight: tab + 1, ArrowLeft: tab - 1, Home: 0, End: D.phases.length - 1 }[e.key];
  if (k === undefined) return;
  e.preventDefault();
  selectTab(k, true);
});

/* ---------- disagreements and sources ---------- */

function renderStatic() {
  $("#dis").innerHTML = D.disagreements.map(d => `<article class="dcard"><h3>${esc(d.title)}</h3><div class="row">
    ${d.positions.map(p => `<div><div class="who">${esc(p.who)} (${p.year})</div><p>${esc(p.text)}</p>${chips(p.sources)}</div>`).join("")}</div>
    ${d.official ? `<div class="off"><span class="tag">Ikke fra hæfterne</span>${esc(d.official.text)}.
      ${chips([extRef(d.official.ref)])}<span class="muted" style="font-size:13px">Tjekket ${esc(D.sources.external[d.official.ref].checked)}.</span></div>` : ""}
    ${d.note ? `<div class="note">${esc(d.note)}</div>` : ""}</article>`).join("");

  $("#books").innerHTML = Object.values(D.sources.books).map(b => `<div class="book">
    <h3><span class="short">${esc(b.short)}</span>${esc(b.title)}</h3>
    <p>${esc(b.publisher)}. ${esc(b.edition)}.</p><p class="muted">${esc(b.pages)}</p>
    <p><a href="${esc(b.url)}" target="_blank" rel="noopener">Åbn PDF'en ↗</a></p></div>`).join("")
    + `<div class="book"><h3><span class="tag">Ikke fra hæfterne</span>Nuværende officielle råd</h3>${Object.values(D.sources.external).map(x =>
      `<p><a href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.label)} ↗</a><br><span class="muted">Opdateret ${esc(x.updated)}, tjekket ${esc(x.checked)}.</span></p>`).join("")}</div>`;

  for (const el of document.querySelectorAll("[data-src]")) el.outerHTML = chips(JSON.parse(el.dataset.src));
}

/* ---------- search ---------- */

const SHOWN = 8;
const docById = new Map();
const pages = { docs: null, byId: new Map(), chunks: null, index: null, spelling: null, loading: null };
const smart = { vecs: null, ask: null, loading: null, failures: 0, retryAt: 0 };

// Smart search runs by itself wherever the browser can handle it, and stays out of the way elsewhere.
// People who asked their browser to save data are not made to download the model.
const smartSupported = () => typeof WebAssembly === "object" && typeof Worker === "function" && !navigator.connection?.saveData
  && smart.failures < 3 && Date.now() >= smart.retryAt;
// A lost connection should not switch it off for good, so a later search tries again, a few times at most.
// The booklet pages are only needed for searching, so they are fetched then. Without them the guide still answers.
const loadPages = () => pages.loading ||= fetch("data/pages.json").then(r => (r.ok ? r.json() : Promise.reject(new Error(r.status)))).then(list => {
  const found = buildPageDocs(list);
  for (const d of found) pages.byId.set(d.id, d);
  pages.chunks = buildPageChunks(found, D.offtopic);
  pages.index = buildIndex(found);
  pages.docs = found;
  // Misspelled words are only put right when the list of real words is there to protect the ones spelled correctly.
  return fetch("data/words.json").then(r => (r.ok ? r.json() : Promise.reject(new Error(r.status))))
    .then(real => { pages.spelling = buildSpelling(spellingTexts(docs, found, D), real); })
    .catch(err => console.warn("Stavehjælpen kunne ikke hentes:", err));
}).catch(err => { console.warn("Hæfternes sider kunne ikke hentes:", err); pages.loading = null; });
const smartFailed = () => { smart.ask = null; smart.failures++; smart.retryAt = Date.now() + 5000; };

const highlightWords = (text, terms) =>
  text.replace(/[a-zæøå0-9]+|[^a-zæøå0-9]+/gi, w => (terms.has(stem(w.toLowerCase())) ? `<mark>${esc(w)}</mark>` : esc(w)));

let seq = 0;
async function search() {
  const typed = $("#q").value.trim(), my = ++seq;
  if (!typed) { $("#results").innerHTML = ""; $("#shint").textContent = $("#sfix").textContent = ""; return; }
  if (!pages.docs) await loadPages();
  if (my !== seq) return;
  const q = pages.spelling ? respellQuery(typed, pages.spelling) : typed;
  $("#sfix").textContent = q === typed ? "" : `Vi søgte efter "${q}".`;
  if (smartSupported() && !smart.ask) loadSmart();
  const keywords = more => renderKeywords(rankScores(bm25(index, q, D.synonyms)), pages.docs ? pageKeywords(pages.index, q, D.synonyms) : [], q, more);
  if (!smart.ask) { keywords(smart.loading); return; }
  // Without a graphics chip an answer takes a second or two; show the ordinary results until then.
  const slow = setTimeout(() => { if (my === seq) keywords(true); }, 250);
  try {
    const qv = await smart.ask(q, () => my === seq);
    if (!qv || my !== seq) return;
    const best = relevant(smartRank(q, qv, { chunks, vecs: smart.vecs, index, synonyms: D.synonyms }));
    const inBooks = pages.docs ? relevant(smartRank(q, qv, { chunks: pages.chunks, vecs: smart.vecs, index: pages.index, synonyms: D.synonyms, strict: PAGES.strict }), PAGES.relevant) : [];
    if (best.length) renderSmart(best, inBooks); else renderNone(inBooks);
  } catch (err) {
    console.warn("Smart søgning fejlede:", err);
    smartFailed();
    if (my === seq) keywords();
  } finally { clearTimeout(slow); }
}

const result = (d, html) => `<div class="res"><h3>${esc(d.title)}</h3><p>${html}</p>${chips(d.sources)}</div>`;

/** Booklet pages come first: they are the source itself. */
function pageResults(ranked) {
  if (!ranked.length) return "";
  return `<h3 class="pgh">Fra hæfterne</h3>${ranked.slice(0, PAGES.shown).map(([id]) => {
    const d = pages.byId.get(id), [ref] = d.sources;
    return `<div class="res pg"><h3>${esc(d.title)}</h3><p>${esc(d.text)}</p>${d.quote
      ? `<blockquote>“${esc(d.quote)}” <cite>${esc(D.sources.books[ref.book].title.split(" – ")[0])}, s. ${esc(ref.page)}</cite></blockquote>` : ""}${chips(d.sources)}</div>`;
  }).join("")}`;
}

/** Someone searching in an emergency must not have to scroll: the call for help stands above every result. */
const urgent = ranked => (ranked[0]?.[0] === "aid:choking"
  ? '<p class="urgent"><strong>Trækker barnet ikke vejret: ring 112.</strong> <a href="#aid">Se, hvad du skal gøre</a></p>' : "");

/** The booklets' pages, then the guide's own points under a heading of their own. */
const together = (inBooks, own) => (inBooks.length && own ? `${pageResults(inBooks)}<h3 class="pgh">Fra guiden</h3>${own}` : pageResults(inBooks) + own);

/** Whole answers: a longer point has its best-matching statement marked, never single words. */
function renderSmart(ranked, inBooks) {
  $("#shint").textContent = "Her er det, der passer bedst til din søgning:";
  $("#results").innerHTML = urgent(ranked) + together(inBooks, ranked.slice(0, SHOWN).map(([id, , part]) => {
    const d = docById.get(id);
    return result(d, d.parts.map((t, i) => (i === part ? `<mark>${esc(t)}</mark>` : esc(t))).join(" "));
  }).join(""));
}

function renderNone(inBooks) {
  $("#shint").textContent = inBooks.length ? "Guiden svarer ikke selv på det, men det gør hæfterne:" : "Det ser ikke ud til, at guiden svarer på det. Den handler om mad og drikke til de mindste. Prøv med andre ord, eller spørg jeres sundhedsplejerske eller læge.";
  $("#results").innerHTML = pageResults(inBooks);
}

function renderKeywords(ranked, inBooks, q, more) {
  const terms = new Set(queryTerms(q, D.synonyms).keys());
  const n = Math.min(inBooks.length, PAGES.shown), pagesFound = n ? `${n} ${n === 1 ? "emne" : "emner"} i hæfterne og ` : "";
  const found = ranked.length
    ? `${pagesFound}${ranked.length} ${ranked.length === 1 ? "punkt" : "punkter"}${pagesFound && " i guiden"} fundet${ranked.length > SHOWN ? ` – viser de ${SHOWN} bedste` : ""}.`
    : inBooks.length ? "Guiden svarer ikke selv på det, men det gør hæfterne." : `Ingen punkter fundet for "${q}". Prøv et andet ord.`;
  $("#shint").textContent = more ? `${found} Flere og bedre svar er på vej …` : found;
  $("#results").innerHTML = urgent(ranked) + together(inBooks, ranked.slice(0, SHOWN).map(([id]) => result(docById.get(id), highlightWords(docById.get(id).text, terms))).join(""));
}

let timer;
$("#q").addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(search, 120); });
$("#sform").addEventListener("submit", e => { e.preventDefault(); clearTimeout(timer); search(); });
// Start fetching as soon as the person goes to the search field, so results improve sooner.
$("#q").addEventListener("focus", () => { if (chunks) loadPages(); if (chunks && smartSupported() && !smart.ask) loadSmart(); });

/** Start the model on one device. Resolves to ask(query, stillWanted) → vector, or null if no longer wanted. */
async function startWorker(device, text, vec) {
  const worker = new Worker(new URL("./smart-worker.js", import.meta.url), { type: "module" });
  const send = msg => new Promise((resolve, reject) => {
    worker.onmessage = ({ data }) => (data.error ? reject(new Error(data.error)) : resolve(data));
    worker.onerror = e => reject(new Error(e.message || "worker"));
    worker.postMessage(msg);
  });
  try { await send({ start: { device, text, vec } }); }
  catch (err) { worker.terminate(); throw err; }
  // One question at a time; questions typed past while waiting are skipped.
  let busy = Promise.resolve();
  return (query, stillWanted) => {
    const answer = busy.then(async () => (stillWanted() ? (await send({ query })).vec : null));
    busy = answer.catch(() => {});
    return answer;
  };
}

function loadSmart() {
  return smart.loading ||= (async () => {
    try {
      const [file] = await Promise.all([fetch("data/embeddings.json").then(r => r.json()), loadPages()]);
      if (file.model !== SEMANTIC.model) throw new Error("embeddings.json passer ikke til modellen");
      // Skip vectors whose text has changed since embeddings.json was built.
      const text = new Map([...chunks, ...(pages.chunks || [])].map(c => [c.id, SEMANTIC.doc(c)]));
      smart.vecs = new Map(file.items.filter(it => text.has(it.id) && hash(text.get(it.id)) === it.h).map(it => [it.id, unpackVec(it)]));
      const [id, vec] = [...smart.vecs][0];
      smart.ask = await startWorker("webgpu", text.get(id), vec).catch(err => {
        console.info("Smart søgning bruger ikke grafikchippen:", err.message);
        return startWorker("wasm", text.get(id), vec);
      });
    } catch (err) {
      console.warn("Smart søgning kunne ikke starte:", err);
      smartFailed();
    }
    smart.loading = null;
    if ($("#q").value.trim()) search();
  })();
}

/* ---------- birth date, Ryd ---------- */

function update() { setAge(); renderRuler(); renderSuggestions(); renderTabs(); }

// "input" as well as "change": some phone date pickers only fire "change" when the field loses focus.
const onDob = () => {
  const v = $("#dob").value;
  store.set(KEY.dob, ageOf(v) ? v : null);
  const p = ageOf(v);
  if (p && !p.unborn) tab = phaseFor(p.f);
  range = null;
  update();
};
$("#dob").addEventListener("input", onDob);
$("#dob").addEventListener("change", onDob);
$("#forget").addEventListener("click", () => {
  for (const k of Object.values(KEY)) store.set(k, null);
  $("#dob").value = "";
  state.checked.clear();
  renderSkills();
  savedNote();
  update();
  $("#dob").focus();
});


/* ---------- start ---------- */

async function start() {
  const parts = await Promise.all(DATA_FILES.map(f => fetch(`data/${f}.json`).then(r => {
    if (!r.ok) throw new Error(`data/${f}.json: ${r.status}`);
    return r.json();
  })));
  D = Object.fromEntries(DATA_FILES.map((f, i) => [f, parts[i]]));
  docs = buildDocs(D);
  for (const d of docs) docById.set(d.id, d);
  chunks = buildChunks(docs, D);
  index = buildIndex(docs);

  const today = new Date(), pad = n => String(n).padStart(2, "0");
  $("#dob").max = `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`;
  const dob = store.get(KEY.dob);
  if (dob && ageOf(dob)) $("#dob").value = dob;
  try { for (const id of JSON.parse(store.get(KEY.skills) || "[]")) if (D.skills.some(s => s.id === id)) state.checked.add(id); } catch { /* ignore */ }

  renderStatic();
  renderSkills();
  savedNote(true);
  setAge();
  if (state.f != null) tab = phaseFor(state.f);
  update();
}

// Kilder og andre links ud af siden åbner altid i en ny fane, også links tilføjet senere.
document.addEventListener("click", e => {
  const a = e.target.closest?.("a[href]");
  if (!a || a.origin === location.origin) return;
  a.target = "_blank";
  a.rel = "noopener";
}, true);

start().catch(err => {
  console.error(err);
  $("#now-list").innerHTML = `<p class="muted">Siden kunne ikke hente sine data. Prøv at genindlæse siden.</p>`;
});
