import { test, expect } from "@playwright/test";
import { SEMANTIC } from "../assets/core.js";

const MTS = "https://www.sst.dk/media/vahjdbr4/mad-til-smaa-fra-maelk-til-familiens-mad.pdf";
const MTB = "https://www.ernaeringsfokus.dk/media/dspptjlg/mad-til-boern_2024_web.pdf";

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
  // Stand-in for transformers.js, so smart search runs end to end without downloading the model.
  const libRequests = [];
  await page.route(SEMANTIC.lib, r => {
    libRequests.push(r.request().url());
    r.fulfill({ status: 200, headers: { "content-type": "text/javascript", "access-control-allow-origin": "*" },
      body: `export const env = {};
        export async function pipeline() {
          return async text => { const v = new Float32Array(768); for (let i = 0; i < 768; i++) v[i] = Math.sin(i * (text.length % 7 + 1)); return { data: v }; };
        }` });
  });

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
  await expect(page.locator("#saved")).toContainText("gemt i denne browser");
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

  // Keyword search, also in English.
  await page.locator("#q").fill("gulerod");
  await expect(page.locator(".res").first()).toBeVisible();
  await expect(page.locator(".res mark").first()).toBeVisible();
  // Smart search is on by default and merges in once the model has loaded.
  await expect(page.locator("#sem-on")).toHaveText("Slå smart søgning fra");
  await expect(page.locator("#shint")).toContainText("smart søgning");
  expect(libRequests.length).toBe(1);
  // It can be turned off, and that choice is remembered.
  await page.locator("#sem-on").click();
  await expect(page.locator("#sem-status")).toContainText("slået fra");
  await expect(page.locator("#shint")).not.toContainText("smart søgning");
  await page.locator("#q").fill("choking");
  await expect(page.locator(".res").first()).toContainText("galt i halsen");
  await expect(page.locator(".res").first().locator(".src").first()).toHaveAttribute("href", /#page=\d+$/);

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
