import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { PAGES, SEMANTIC, buildChunks, buildDocs, buildPageChunks, buildPageDocs, hash } from "../assets/core.js";
import { loadData } from "../scripts/load-data.mjs";

const MTS = "https://www.sst.dk/media/vahjdbr4/mad-til-smaa-fra-maelk-til-familiens-mad.pdf";
const MTB = "https://www.ernaeringsfokus.dk/media/dspptjlg/mad-til-boern_2024_web.pdf";

// Stand-in for transformers.js, so smart search runs end to end without downloading the model:
// known texts get their stored vector, and every query gets the vector of the point about pea-sized pieces.
async function fakeModel({ broken = false, answer = "rule:kod-aerter" } = {}) {
  const D = await loadData();
  const { items } = JSON.parse(await readFile(new URL("../data/embeddings.json", import.meta.url), "utf8"));
  const byId = new Map(items.map(i => [i.id, i]));
  const known = Object.fromEntries(buildChunks(buildDocs(D), D).slice(0, 1).map(c => [SEMANTIC.doc(c), byId.get(c.id)]));
  return `const known = ${JSON.stringify(known)}, query = ${JSON.stringify(byId.get(answer))};
    const unpack = ({ s, q }) => Float32Array.from(atob(q), c => ((c.charCodeAt(0) << 24) >> 24) * s);
    export const env = {};
    export async function pipeline() {
      return async text => ({ data: ${broken} ? new Float32Array(768).fill(0.036) : unpack(known[text] || query) });
    }`;
}
const serveModel = async (page, opts, seen = []) => {
  const body = await fakeModel(opts);
  await page.route(url => url.href.startsWith(SEMANTIC.lib), r => {
    seen.push(r.request().url());
    r.fulfill({ status: 200, headers: { "content-type": "text/javascript", "access-control-allow-origin": "*" }, body });
  });
};

// Seven months and a bit before "today" in local time.
function dobMonthsAgo(months) {
  const d = new Date();
  d.setDate(1); // avoid month-end overflow
  d.setMonth(d.getMonth() - months);
  const p = n => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-01`;
}

test("forsiden virker uden fejl; kun smart søgning henter udefra", async ({ page }) => {
  const problems = [];
  page.on("console", m => { if (m.type() === "error") problems.push(m.text()); });
  page.on("pageerror", e => problems.push(String(e)));
  const external = [];
  await page.route(url => !/^http:\/\/localhost:4173\//.test(url.href) && !url.href.startsWith("data:"), r => { external.push(r.request().url()); r.abort(); });
  const libRequests = [];
  await serveModel(page, {}, libRequests);

  await page.goto("/");
  await expect(page.locator("h1")).toHaveText("Fra mælk til familiens mad");
  await expect(page.locator("#age")).toHaveText("Indtast fødselsdato");

  // Birth date → age, ruler, suggestions.
  await page.locator("#dob").fill(dobMonthsAgo(7));
  await expect(page.locator("#age")).toContainText("7 måneder");
  await expect(page.locator(".nowl").first()).toBeVisible();
  await expect(page.locator(".rl.on .pill.on").first()).toHaveText("Passer nu");
  // Every ruler row lists its sources, starting with the MtB 34–35 chart.
  const rows = page.locator(".rl:not(.axisrow)");
  expect(await rows.count()).toBeGreaterThan(10);
  expect(await page.locator(".rl:not(.axisrow):not(:has(.rsrc .src))").count()).toBe(0);
  await expect(rows.first().locator(".rsrc .src").first()).toHaveAttribute("href", `${MTB}#page=18`);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "ingen vandret rulning").toBe(true);
  await expect(page.locator(".rl.on").first()).toBeVisible();
  await expect(page.locator("#now-list .it").first()).toBeVisible();
  await expect(page.locator('.tab[aria-selected="true"]')).toContainText("7-8 mdr.");

  // Tick a skill and see it remembered after a reload, together with the birth date.
  const pincer = page.locator('.sk[data-id="pincer"]');
  await pincer.click();
  await expect(pincer).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#saved")).toContainText("gemt på denne enhed");
  await page.reload();
  await expect(page.locator("#age")).toContainText("7 måneder");
  await expect(page.locator('.sk[data-id="pincer"]')).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#saved")).toContainText("hentet fra sidste gang");

  // Source chips point at the right PDF page.
  const chew = page.locator(".skw", { has: page.locator('.sk[data-id="chew"]') });
  await expect(chew.locator(".src", { hasText: "MtB 10–11" })).toHaveAttribute("href", `${MTB}#page=6`);
  await expect(chew.locator(".src", { hasText: "MtS 17" })).toHaveAttribute("href", `${MTS}#page=17`);
  // Sources always open directly in a new tab – never in an iframe.
  await expect(chew.locator(".src").first()).toHaveAttribute("target", "_blank");
  await expect(page.locator("iframe, dialog")).toHaveCount(0);
  const sameTab = await page.$$eval('a[href^="http"]', as => as.filter(a => a.target !== "_blank").map(a => a.href));
  expect(sameTab, "alle kilder åbner i ny fane").toEqual([]);
  await expect(page.locator('.src[data-book="sb"]').first()).toHaveAttribute("href", /sundeboern_tilgaengelig\.pdf#page=\d+$/);

  // Smart search runs by itself: a question gives whole answers, not marked words.
  await page.locator("#q").fill("how big should the pieces be?");
  await expect(page.locator("#shint")).toContainText("passer bedst");
  await expect(page.locator(".res")).not.toHaveCount(0);
  expect(await page.locator(".res:not(.pg)").count()).toBeLessThanOrEqual(8);
  await expect(page.locator("#results")).toContainText("på størrelse med ærter");
  for (const t of await page.locator(".res mark").allTextContents()) expect(t.trim().split(/\s+/).length, t).toBeGreaterThan(1);
  await expect(page.locator(".res").first().locator(".src").first()).toHaveAttribute("href", /#page=\d+$/);
  expect(libRequests.length).toBe(1);

  // Phase tabs work with the keyboard.
  await page.locator('.tab[aria-selected="true"]').focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.locator('.tab[aria-selected="true"]')).toContainText("8-9 mdr.");

  // "Ryd" forgets everything.
  await page.locator("#range button", { hasText: "1–3 år" }).click();
  await expect(page.locator(".rl", { hasText: "Syrnede mælkeprod. med meget protein" })).toBeVisible();

  await page.locator("#forget").click();
  await page.reload();
  await expect(page.locator("#age")).toHaveText("Indtast fødselsdato");
  await expect(page.locator('.sk[aria-pressed="true"]')).toHaveCount(0);

  expect(external, "ingen andre eksterne kald").toEqual([]);
  expect(problems).toEqual([]);
});

test("almindelig søgning, når browseren ikke kan køre smart søgning", async ({ page }) => {
  await serveModel(page, { broken: true });
  await page.goto("/");
  await page.locator("#q").fill("choking");
  await expect(page.locator(".res:not(.pg)").first()).toContainText("galt i halsen");
  await expect(page.locator(".res mark").first()).toBeVisible();
  await expect(page.locator("#shint")).toHaveText(/fundet( – viser de 8 bedste)?\.$/);
  // One shared word ("store rovfisk") must not beat a point that matches the whole question.
  await page.locator("#q").fill("hvor store skal stykkerne være");
  await expect(page.locator(".res:not(.pg)").first()).toContainText(/stykke|bidder/);
  await expect(page.locator(".res:not(.pg)").first()).not.toContainText("rovfisk");
  // Filler words are not search terms: "hvor … være" must not decide the ranking.
  await page.locator("#q").fill("hvor være");
  await expect(page.locator("#shint")).toContainText("Ingen punkter");
});

test("ingen download, når browseren skal spare på data", async ({ page }) => {
  const seen = [];
  await serveModel(page, {}, seen);
  await page.addInitScript(() => Object.defineProperty(navigator, "connection", { value: { saveData: true } }));
  await page.goto("/");
  await page.locator("#q").fill("gulerod");
  await expect(page.locator(".res mark").first()).toBeVisible();
  expect(seen).toEqual([]);
});

test("ingen teknisk snak på siden, og ingen knap til smart søgning", async ({ page }) => {
  await serveModel(page);
  await page.goto("/");
  await expect(page.locator(".it").first()).toBeVisible();
  await page.locator("#q").fill("gulerod");
  await expect(page.locator("#shint")).toContainText("passer bedst");
  expect(await page.locator("body").innerText()).not.toMatch(/embedding|gemma|sprogmodel|hugging|jsdelivr|cache|localstorage|licens|kildekode|\bMB\b|smart søgning/i);
  await expect(page.locator("#soeg button")).toHaveCount(1);
});

test("smart søgning virker, selv om grafikchippen ikke gør", async ({ page }) => {
  // Like the real library: once webgpu has failed, that copy of the module cannot start wasm either.
  const body = "Object.defineProperty(navigator, 'gpu', { value: {} });" + (await fakeModel()).replace("export async function pipeline() {", `let dead = false;
    export async function pipeline(task, model, { device }) {
      if (device === "webgpu") dead = true;
      if (dead) throw new Error("no available backend found");`);
  await page.route(url => url.href.startsWith(SEMANTIC.lib), r =>
    r.fulfill({ status: 200, headers: { "content-type": "text/javascript", "access-control-allow-origin": "*" }, body }));
  await page.goto("/");
  await page.locator("#q").fill("how big should the pieces be?");
  await expect(page.locator("#shint")).toContainText("passer bedst");
});

test("smart søgning prøver igen efter et netværksudfald", async ({ page }) => {
  await page.clock.install();
  let down = true;
  const body = await fakeModel();
  await page.route(url => url.href.startsWith(SEMANTIC.lib), r => (down ? r.abort()
    : r.fulfill({ status: 200, headers: { "content-type": "text/javascript", "access-control-allow-origin": "*" }, body })));
  await page.goto("/");
  await page.locator("#q").fill("gulerod");
  await page.clock.runFor(500);
  await expect(page.locator("#shint")).toHaveText(/fundet[^…]*$/);
  down = false;
  await page.clock.runFor(6000);
  await page.locator("#q").fill("gulerødder");
  await page.clock.runFor(200);
  await expect(page.locator("#shint")).toContainText("passer bedst");
});

test("siger det ærligt, når guiden ikke svarer på spørgsmålet", async ({ page }) => {
  const { offtopic } = await loadData();
  await serveModel(page, { answer: `offtopic:${hash(offtopic[0])}` });
  await page.goto("/");
  await page.locator("#q").fill("min baby sover dårligt om natten");
  await expect(page.locator("#shint")).toContainText("Det ser ikke ud til, at guiden svarer på det");
  await expect(page.locator(".res")).toHaveCount(0);
  // A real food is never turned away, even when the rest of the question looks off topic.
  // Neither is one asked in English, or with a typo.
  for (const q of ["min baby har spist honning", "how big should the pieces be?", "vindruger"]) {
    await page.locator("#q").fill("");
    await expect(page.locator("#shint")).toBeEmpty();
    await page.locator("#q").fill(q);
    await expect(page.locator("#shint")).toContainText("passer bedst");
  }
});

test("søgningen viser også hæfternes sider, med et kort citat og kilde", async ({ page }) => {
  const D = await loadData();
  const list = JSON.parse(await readFile(new URL("../data/pages.json", import.meta.url), "utf8"));
  const wanted = list.find(p => p.book === "mts" && p.quote);
  const [doc] = buildPageDocs([wanted]);
  await serveModel(page, { answer: buildPageChunks([doc], D.offtopic)[0].id });
  await page.goto("/");
  await page.locator("#q").fill(wanted.title);
  await expect(page.locator("#shint")).toContainText(/passer bedst|det gør hæfterne/);
  const hit = page.locator(".res.pg", { has: page.getByRole("heading", { name: wanted.title, exact: true }) }).first();
  await expect(hit).toContainText(wanted.text);
  await expect(hit.locator("blockquote")).toContainText(wanted.quote);
  await expect(hit.locator("cite")).toHaveText(`Mad til små, s. ${wanted.page}`);
  await expect(hit.locator(".src")).toHaveAttribute("href", `${MTS}#page=${wanted.page}`);
  await expect(hit.locator(".src")).toHaveAttribute("target", "_blank");
  expect(await page.locator(".res.pg").count()).toBeLessThanOrEqual(PAGES.shown);
  // The source itself comes first, the guide's own points after it.
  const kinds = await page.locator(".res").evaluateAll(els => els.map(e => e.classList.contains("pg")));
  expect(kinds[0]).toBe(true);
  expect(kinds.lastIndexOf(true), "hæfternes sider står samlet øverst").toBe(kinds.filter(Boolean).length - 1);
});

test("ved kvælning står 112 og vejen til førstehjælp over alle resultater", async ({ page }) => {
  for (const opts of [{ broken: true }, { answer: "aid:choking" }]) {
    await page.unrouteAll();
    await serveModel(page, opts);
    await page.goto("/");
    for (const q of ["choking", "baby kan ikke få vejret"]) {
      await page.locator("#q").fill(q);
      await expect(page.locator("#shint")).toHaveText(opts.broken ? /fundet[^…]*$/ : /passer bedst/);
      await expect(page.locator("#results > :first-child")).toContainText("ring 112");
      await expect(page.locator(".urgent a")).toHaveAttribute("href", "#aid");
    }
    await page.locator(".urgent a").click();
    await expect(page.locator("#aid")).toBeInViewport();
    await page.locator("#q").fill("gulerod");
    if (opts.broken) await expect(page.locator(".urgent")).toHaveCount(0);
  }
});

test("stavefejl bliver rettet, og rigtigt stavede ord bliver ladt i fred", async ({ page }) => {
  await serveModel(page, { broken: true });
  await page.goto("/");
  const fix = page.locator("#sfix");
  await page.locator("#q").fill("lasange");
  await expect(page.locator(".res.pg").first()).toContainText(/lasagne/i);
  await expect(fix).toHaveText('Vi søgte efter "lasagne".');
  for (const [typed, meant] of [["vindruger", "vindruer"], ["havregrod", "havregrød"], ["pop corn", "popcorn"]]) {
    await page.locator("#q").fill(typed);
    await expect(fix).toHaveText(`Vi søgte efter "${meant}".`);
  }
  for (const q of ["gulerod", "baby vil ikke sove", "start i skole", "bade baby", "how to serve bread"]) {
    await page.locator("#q").fill("lasange");
    await expect(fix).not.toBeEmpty();
    await page.locator("#q").fill(q);
    await expect(fix).toBeEmpty();
  }
  await page.locator("#q").fill("");
  await expect(fix).toBeEmpty();
});

test("søgningen virker stadig, når hæfternes sider ikke kan hentes", async ({ page }) => {
  await serveModel(page);
  await page.route("**/data/pages.json", r => r.abort());
  await page.goto("/");
  await page.locator("#q").fill("how big should the pieces be?");
  await expect(page.locator("#shint")).toContainText("passer bedst");
  await expect(page.locator(".res.pg")).toHaveCount(0);
});

test("rådene følger kilderne: intet skemad før 4 måneder, og mælk har et loft", async ({ page }) => {
  await page.goto("/");
  const daily = page.locator("#daily");
  // Under 4 months: only milk (Mad til små s. 7).
  await page.locator("#dob").fill(dobMonthsAgo(2));
  await expect(daily).toContainText("ingen skemad, før barnet er over 4 måneder");
  await expect(daily).not.toContainText("fedtstof");
  await expect(daily).not.toContainText("smagsprøver");
  // ¾ litre is a maximum at 9 months, not a target (Mad til små s. 87).
  await page.locator("#dob").fill(dobMonthsAgo(7));
  await expect(daily).toContainText("højst ¾ liter i alt");
  await page.locator("#dob").fill(dobMonthsAgo(10));
  await expect(daily).toContainText("højst 7,5 dl");
  await expect(daily).toContainText("ikke komælk som drikkemælk");
  await expect(page.locator("#now-list")).toContainText("højst ½ dl om dagen");
});
