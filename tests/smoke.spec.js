import { test, expect } from "@playwright/test";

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

test("forsiden virker uden fejl og uden eksterne kald", async ({ page }) => {
  const problems = [];
  page.on("console", m => { if (m.type() === "error") problems.push(m.text()); });
  page.on("pageerror", e => problems.push(String(e)));
  const external = [];
  await page.route(url => !/^http:\/\/localhost:4173\//.test(url.href) && !url.href.startsWith("data:"), r => { external.push(r.request().url()); r.abort(); });

  await page.goto("/");
  await expect(page.locator("h1")).toHaveText("Fra mælk til familiens mad");
  await expect(page.locator("#age")).toHaveText("Indtast fødselsdato");

  // Birth date → age, ruler, suggestions.
  await page.locator("#dob").fill(dobMonthsAgo(7));
  await expect(page.locator("#age")).toContainText("7 måneder");
  await expect(page.locator(".nowl").first()).toBeVisible();
  await expect(page.locator(".rl.on .pill.on").first()).toHaveText("Passer nu");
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
  await expect(page.locator('.src[data-book="sb"]').first()).toHaveAttribute("href", /sundeboern_tilgaengelig\.pdf#page=\d+$/);

  // Keyword search, also in English.
  await page.locator("#q").fill("gulerod");
  await expect(page.locator(".res").first()).toBeVisible();
  await expect(page.locator(".res mark").first()).toBeVisible();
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

  expect(external, "ingen eksterne kald uden opt-in").toEqual([]);
  expect(problems).toEqual([]);
});
