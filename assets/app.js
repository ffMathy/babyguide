// Fra mælk til familiens mad – browser app. No backend, no tracking: state lives in localStorage only.
import {
  DATA_FILES, pdfUrl, refLabel, mdr, ageOf, ageText, classify, rangeFor, buildDocs,
  SEMANTIC, unpackVec, dot, hash, stem, tokens, buildIndex, queryTerms, bm25, mergeScores,
} from "./core.js";

const $ = s => document.querySelector(s);
const KEY = { dob: "fmtfm.dob", skills: "fmtfm.skills", sem: "fmtfm.semantic" };
const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { /* private mode */ } },
};

let D, docs, index;
const state = { f: null, checked: new Set() };

/* ---------- source chips ---------- */

function chip(ref) {
  if (ref.url) // not from the booklets: always labelled
    return `<a class="src ext" href="${esc(ref.url)}" target="_blank" rel="noopener"><span class="tag">Ikke fra hæfterne</span>${esc(ref.label)}</a>`;
  const b = D.sources.books[ref.book];
  return `<a class="src" href="${esc(pdfUrl(ref, D.sources))}" target="_blank" rel="noopener" data-book="${ref.book}"
    title="${esc(`${b.title}, s. ${ref.page} (åbner PDF'en)`)}">${esc(refLabel(ref, D.sources))}</a>`;
}
const chips = refs => `<div class="srcs">${refs.map(chip).join("")}</div>`;
const extRef = id => ({ ...D.sources.external[id], label: `${D.sources.external[id].label} ↗` });

/* ---------- PDF viewer popover ---------- */

const canFrame = () => navigator.pdfViewerEnabled !== false && matchMedia("(min-width: 760px) and (pointer: fine)").matches;

function openViewer(a) {
  const dlg = $("#viewer"), body = $("#vbody");
  $("#vt").textContent = a.title.replace(/ \(åbner PDF'en\)$/, "");
  $("#vopen").href = a.href;
  body.replaceChildren(Object.assign(document.createElement("iframe"), { src: a.href, title: a.title, referrerPolicy: "no-referrer" }));
  dlg.showModal();
}
function closeViewer() { $("#viewer").close(); }

document.addEventListener("click", e => {
  const a = e.target.closest("a.src[data-book]");
  if (!a || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  if (!D.sources.books[a.dataset.book].frame || !canFrame()) return; // new tab
  e.preventDefault();
  openViewer(a);
});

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
      : start > f ? `<span class="pill soon">Fra ca. ${mdr(Math.round(start))}</span>` : `<span class="pill">Vokset fra</span>`;
    return `<div class="rl${active ? " on" : ""}"><span class="nm" id="rl${i}">${esc(r.name)}</span>
      <span class="track" role="img" aria-labelledby="rl${i}">${bars}${showNow ? `<span class="nowl" style="left:${X(f)}%"></span>` : ""}</span>${pill}</div>`;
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
    ? `${n} kryds hentet fra sidste gang (gemt i denne browser).`
    : `${n} kryds gemt i denne browser – de huskes til næste gang.`;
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
    `<div class="need">${x.to >= 72 ? "Gælder også for større børn" : `Til ca. ${mdr(x.to)}`}</div>${flag(x)}`)).join("");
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
    <div><h3>En typisk dag</h3><table class="stack"><thead><tr><th scope="col">Hvornår</th><th scope="col">Hvad</th></tr></thead>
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

const docById = new Map();
const sem = { vecs: null, embed: null, loading: null, failed: false };

function highlight(text, terms) {
  return esc(text).replace(/[a-zæøå0-9]+/gi, w => (terms.has(stem(w.toLowerCase())) ? `<mark>${w}</mark>` : w));
}

let seq = 0;
async function search() {
  const q = $("#q").value.trim(), my = ++seq;
  if (!q) { $("#results").innerHTML = ""; $("#shint").textContent = ""; return; }
  const kw = bm25(index, q, D.synonyms);
  render(mergeScores(kw, null), q, false);
  if (store.get(KEY.sem) && !sem.vecs && !sem.failed) loadSemantic(); // remembered opt-in: load on first search
  if (sem.embed && sem.vecs && tokens(q).length) {
    try {
      const qv = await sem.embed(q);
      if (my !== seq) return;
      const s = new Map([...sem.vecs].map(([id, v]) => [id, dot(qv, v)]));
      render(mergeScores(kw, s, SEMANTIC.merge), q, true);
    } catch { /* keep keyword results */ }
  }
}

function render(ranked, q, smart) {
  const terms = new Set(queryTerms(q, D.synonyms).keys());
  const top = ranked.slice(0, 8).map(([id]) => docById.get(id)).filter(Boolean);
  $("#shint").textContent = top.length
    ? `${ranked.length} ${ranked.length === 1 ? "punkt" : "punkter"} fundet${smart ? " (smart søgning)" : ""}${ranked.length > 8 ? " – viser de 8 bedste" : ""}.`
    : `Ingen punkter fundet for "${q}". Prøv et andet ord${sem.vecs ? "" : " eller slå smart søgning til"}.`;
  $("#results").innerHTML = top.map(d => `<div class="res"><h3>${esc(d.title)}</h3><p>${highlight(d.text, terms)}</p>${chips(d.sources)}</div>`).join("");
}

let timer;
$("#q").addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(search, 120); });
$("#sform").addEventListener("submit", e => { e.preventDefault(); clearTimeout(timer); search(); });

/* ---------- opt-in semantic search ---------- */

function semStatus(t) { $("#sem-status").textContent = t; }

async function loadSemantic() {
  if (sem.loading) return sem.loading;
  const btn = $("#sem-on"), prog = $("#sem-prog");
  btn.disabled = true;
  prog.hidden = false;
  semStatus("Henter sprogmodellen …");
  sem.loading = (async () => {
    try {
      const [{ pipeline, env }, file] = await Promise.all([
        import(/* @vite-ignore */ SEMANTIC.lib),
        fetch("data/embeddings.json").then(r => r.json()),
      ]);
      if (file.model !== SEMANTIC.model) throw new Error("embeddings.json passer ikke til modellen");
      const text = new Map(docs.map(d => [d.id, SEMANTIC.doc(d)]));
      // Skip vectors whose text has changed since embeddings.json was built.
      sem.vecs = new Map(file.items.filter(it => text.get(it.id) && hash(text.get(it.id)) === it.h).map(it => [it.id, unpackVec(it)]));

      env.allowLocalModels = false;
      const files = new Map();
      const progress_callback = p => {
        if (p.status !== "progress" || !p.total) return;
        files.set(p.file, [p.loaded, p.total]);
        let a = 0, b = 0;
        for (const [l, t] of files.values()) { a += l; b += t; }
        prog.value = (a / b) * 100;
        semStatus(`Henter sprogmodellen … ${Math.round(a / 1e6)} af ${Math.round(b / 1e6)} MB`);
      };
      const make = device => pipeline("feature-extraction", SEMANTIC.model, { dtype: SEMANTIC.dtype, device, progress_callback });
      let extract;
      if (navigator.gpu) { try { extract = await make("webgpu"); } catch { extract = null; } }
      extract ||= await make("wasm");
      sem.embed = async q => (await extract(SEMANTIC.query(q), { pooling: "mean", normalize: true })).data;
      await sem.embed("test");
      store.set(KEY.sem, "1");
      prog.hidden = true;
      btn.textContent = "Smart søgning er slået til";
      semStatus(`Klar. Modellen ligger nu i browserens cache. ${sem.vecs.size} af ${docs.length} punkter kan søges med smart søgning.`);
      if ($("#q").value.trim()) search();
    } catch (err) {
      console.warn("Smart søgning kunne ikke starte:", err);
      sem.failed = true; sem.vecs = null; sem.embed = null;
      store.set(KEY.sem, null);
      prog.hidden = true;
      btn.disabled = false;
      semStatus("Smart søgning kunne ikke starte i denne browser. Den almindelige søgning virker stadig.");
    }
  })();
  return sem.loading;
}
$("#sem-on").addEventListener("click", () => { sem.failed = false; sem.loading = null; loadSemantic(); });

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

$("#vclose").addEventListener("click", closeViewer);
$("#viewer").addEventListener("close", () => $("#vbody").replaceChildren());
$("#viewer").addEventListener("click", e => { if (e.target === e.currentTarget) closeViewer(); });

/* ---------- start ---------- */

async function start() {
  const parts = await Promise.all(DATA_FILES.map(f => fetch(`data/${f}.json`).then(r => {
    if (!r.ok) throw new Error(`data/${f}.json: ${r.status}`);
    return r.json();
  })));
  D = Object.fromEntries(DATA_FILES.map((f, i) => [f, parts[i]]));
  docs = buildDocs(D);
  for (const d of docs) docById.set(d.id, d);
  index = buildIndex(docs);

  const today = new Date(), pad = n => String(n).padStart(2, "0");
  $("#dob").max = `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`;
  const dob = store.get(KEY.dob);
  if (dob && ageOf(dob)) $("#dob").value = dob;
  try { for (const id of JSON.parse(store.get(KEY.skills) || "[]")) if (D.skills.some(s => s.id === id)) state.checked.add(id); } catch { /* ignore */ }

  $("#sem-model").textContent = "EmbeddingGemma 2 (Google, Apache 2.0)";
  $("#sem-size").textContent = "ca. 230 MB første gang";
  if (store.get(KEY.sem)) semStatus("Smart søgning er slået til og starter ved din første søgning.");

  renderStatic();
  renderSkills();
  savedNote(true);
  setAge();
  if (state.f != null) tab = phaseFor(state.f);
  update();
}

start().catch(err => {
  console.error(err);
  $("#now-list").innerHTML = `<p class="muted">Siden kunne ikke hente sine data. Prøv at genindlæse siden.</p>`;
});
