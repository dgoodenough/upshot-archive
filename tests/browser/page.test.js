"use strict";
/* Does the page still work? Opens it in Chromium and uses it, on a desktop and a phone screen.

       npm install --no-save playwright@1.63.0 && npx playwright install chromium
       node --test tests/browser/*.test.js

   The page is one generated file, so this is the only check a refresh gets before it is live.
   Any script error, missing file or lost page counter fails the test that saw it. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { after, before, test } = require("node:test");
const { chromium } = require("playwright");

const SITE = path.join(__dirname, "..", "..");
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css",
                ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png" };

let server, base, browser;
before(async () => {
  server = http.createServer((req, res) => {
    let { pathname } = new URL(req.url, "http://x");
    if (pathname.endsWith("/")) pathname += "index.html";
    const file = path.join(SITE, path.normalize(pathname));
    if (!file.startsWith(SITE) || !fs.existsSync(file)) { res.writeHead(404).end(); return; }
    res.writeHead(200, { "content-type": TYPES[path.extname(file)] || "text/plain" });
    fs.createReadStream(file).pipe(res);
  });
  await new Promise(done => server.listen(0, "127.0.0.1", done));
  base = `http://127.0.0.1:${server.address().port}/`;
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); server?.close(); });

const SCREENS = { desktop: { width: 1440, height: 900 }, phone: { width: 390, height: 844 } };
function pageTest(name, body, file = "") {
  for (const [screen, viewport] of Object.entries(SCREENS)) {
    test(`${name} (${screen})`, async () => {
      const context = await browser.newContext({ viewport, locale: "en-US" });
      try {
        const page = await context.newPage();
        page.setDefaultTimeout(10_000);
        const problems = [];
        let counted = 0;
        page.on("pageerror", e => problems.push(e.message));
        page.on("response", r => {
          if (r.url().startsWith(base) && r.status() >= 400 && !r.url().endsWith("/favicon.ico")) {
            problems.push(`${r.status()} ${r.url()}`);
          }
        });
        // Nothing here depends on another site being up, or is counted as a visit.
        await page.route(url => !url.href.startsWith(base) && /^https?:/.test(url.href), route => {
          const url = route.request().url();
          if (url.includes("gc.zgo.at")) counted++;
          return route.fulfill({ contentType: "text/javascript", body: "" });
        });
        await page.goto(base + file);
        await body(page, screen);
        assert.deepEqual(problems, [], "the page raised errors");
        assert.equal(counted, 1, "the page counter should load exactly once");
        const spill = await page.evaluate(() =>
          document.documentElement.scrollWidth - document.documentElement.clientWidth);
        assert.ok(spill <= 1, `the page is ${spill}px wider than the screen`);
      } finally { await context.close(); }
    });
  }
}

const text = (page, sel) => page.locator(sel).innerText();

pageTest("every card is filled in", async page => {
  await page.waitForFunction(() => document.querySelectorAll("#cloud span").length > 10);
  assert.match(await text(page, "#stats"), /episodes/i);
  assert.ok(await page.locator("#bars > *").count() >= 4, "no hosts listed");
  assert.ok((await text(page, "#tw")).trim(), "This week in Upshot history is empty");
  assert.equal(await page.locator("#chart polyline").count(), 3, "three names start on the chart");
});

pageTest("the filters and the chart respond", async page => {
  await page.waitForFunction(() => document.querySelectorAll("#cloud span").length > 10);
  const all = await page.locator("#cloud").innerHTML();
  await page.click('#fcat [data-k="course"]');
  await page.waitForFunction(was => document.getElementById("cloud").innerHTML !== was, all);
  const hours = await text(page, "#bars");
  await page.click('#fmetric [data-m="eps"]');
  assert.notEqual(await text(page, "#bars"), hours);
  await page.locator("#cmpleg b").first().click();
  assert.equal(await page.locator("#chart polyline").count(), 2, "removing a name should drop its line");
});

// The page is generated outside this repository, so a refresh can bring back wording fixed by hand.
test("the public page does not call itself private", () => {
  const html = fs.readFileSync(path.join(SITE, "index.html"), "utf8");
  assert.doesNotMatch(html, /local (&amp;|&|and) private|not shared/i);
});
