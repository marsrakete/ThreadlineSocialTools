"use strict";
const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require("playwright");
const root = path.resolve(__dirname, "../bsky-edit-detector-extension/bsky-edit-detector-extension");

/** Prüft Feed, Nachprüfung, Dialog und Verlauf ohne externe Zugriffe. Keine Parameter. @returns {Promise<void>} Abschluss der Prüfungen. */
async function checkBrowser() {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    page.setDefaultTimeout(5000);
    const uri = "at://did:plc:test/app.bsky.feed.post/demo";
    const start = "2026-12-15T17:00:00Z";
    const original = { uri, cid: "old", likeCount: 0, record: { $type: "app.bsky.feed.post", text: 'Hallo Welt #Thema 50% "Zitat" <Test> & Ende', createdAt: start } };
    const latest = { uri, cid: "new", likeCount: 1234, quoteCount: 4, replyCount: 2, repostCount: 1,
      editedAt: "2026-12-15T17:00:40Z", record: { ...original.record, text: 'Hallo Bluesky #Thema 50% "Zitat" <Test> & Ende' } };
    let post = original;
    let loads = 0;
    let unavailable = false;
    /** Simuliert eine Bluesky-Karte und die öffentlichen APIs. @param {object} route Abgefangener Aufruf. @returns {Promise<void>} Beantwortete Anfrage. */
    async function respond(route) {
      const url = new URL(route.request().url());
      if (url.pathname === "/thread-templates.html") {
        return route.fulfill({ path: path.join(root, "thread-templates.html"), contentType: "text/html" });
      }
      if (url.hostname === "bsky.app") {
        return route.fulfill({ contentType: "text/html", body: '<article><a href="/profile/did:plc:test/post/demo">Post</a><a href="/profile/did:plc:test/post/demo">Zeit</a></article>' });
      }
      let json = {};
      if (url.pathname.endsWith("getRecord")) json = { cid: post.cid, value: post.record };
      if (url.pathname.endsWith("getPostThread")) {
        json = { thread: { post, replies: [] } };
        if (post === latest) {
          json.thread.replies.push({ post: { record: { text: "Erste", reply: { parent: { uri, cid: "old" } } } } });
          for (let index = 2; index <= 8; index++) {
            json.thread.replies.push({ post: { record: { text: `Beitrag${index}`, reply: { parent: { uri, cid: "new" } } } } });
          }
        }
      }
      if (url.pathname.endsWith("getPostVersions")) {
        loads++;
        if (!unavailable) {
          json = { uri, versions: [post] };
          if (post === latest) json.versions.push(original);
        }
      }
      await route.fulfill({ json, headers: { "Access-Control-Allow-Origin": "*" } });
    }
    await page.route("**/*", respond);
    await page.clock.install({ time: new Date(start) });
    await page.goto("https://bsky.app/");
    await page.addStyleTag({ path: path.join(root, "styles.css") });
    await page.addScriptTag({ content: "globalThis.chrome ||= {}; globalThis.chrome.runtime = { getURL: name => location.origin + '/' + name }; globalThis.BskyEditDetectorConnection = { reportRequest() {} }" });
    for (const file of ["post-versions.js", "version-view.js", "content.js"]) {
      await page.addScriptTag({ path: path.join(root, file) });
    }
    await page.waitForTimeout(500);
    assert.deepEqual(errors, []);
    const badge = page.locator(".bsky-edit-detector-badge");
    assert.equal(await badge.count(), 0);
    post = latest;
    await page.clock.fastForward(61000);
    await badge.waitFor();
    assert.equal(await badge.count(), 1);
    assert.equal(loads, 0);
    await badge.click();
    const dialog = page.locator(".bsky-edit-detector-dialog");
    await dialog.locator(".threadline-version-stats").first().waitFor();
    assert.match(await dialog.innerText(), /Likes 0/);
    assert.match(await dialog.innerText(), /Likes 1\.234 · Reposts 1 · Antworten 2 · Zitate 4/);
    assert.equal(await dialog.locator("[data-side=old] .bsky-edit-detector-removed").innerText(), "Welt");
    assert.equal(await dialog.locator("[data-side=new] .bsky-edit-detector-added").innerText(), "Bluesky");
    for (const width of [1200, 360]) {
      await page.setViewportSize({ width, height: 780 });
      assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth));
      const [left, right] = await dialog.locator(".bsky-edit-detector-panel").evaluateAll(items => items.map(el => el.getBoundingClientRect().toJSON()));
      if (width < 400) assert.ok(right.top >= left.bottom);
      else assert.ok(right.left >= left.right);
    }
    await page.keyboard.press("Escape");
    unavailable = true;
    await badge.click();
    await dialog.getByText("Eine frühere Fassung ist derzeit nicht abrufbar.").waitFor();
    await page.keyboard.press("Escape");
    unavailable = false;
    await page.locator(".bsky-edit-detector-thread-button").click();
    const thread = page.locator(".bsky-edit-detector-thread-dialog");
    const cards = thread.locator(".tl-version");
    await cards.first().waitFor();
    assert.equal(await cards.count(), 2);
    assert.equal(await thread.locator("details[open]").count(), 0);
    assert.equal(await thread.locator("svg").count(), 0);
    assert.match(await cards.first().innerText(), /Original[\s\S]*Welt[\s\S]*Likes 0[\s\S]*Erste/);
    assert.doesNotMatch(await cards.last().innerText(), /Erste/);
    assert.match(await cards.last().innerText(), /Aktuelle Fassung[\s\S]*Bluesky[\s\S]*Likes 1\.234/);
    for (const fragment of ["#Thema", "50%", '"Zitat"', "<Test>", "&"]) {
      assert.ok((await cards.first().innerText()).includes(fragment), fragment);
    }
    assert.ok(await thread.evaluate(el => el.scrollWidth <= el.clientWidth));
    await page.getByRole("button", { name: "Weiter" }).click();
    assert.match(await cards.last().innerText(), /Beitrag8/);
    await page.getByRole("button", { name: "Zurück" }).click();
    assert.match(await cards.last().innerText(), /Beitrag2/);
    await thread.getByText("Technische Details").click();
    assert.equal(await thread.locator("tbody tr").count(), 9);
    assert.ok(await thread.evaluate(el => el.scrollWidth <= el.clientWidth));
    assert.equal(loads, 3);
    await page.keyboard.press("Escape");
    post = original;
    original.record.text = "Was in der heutigen Zeit verloren geht, ist wohl die Fähigkeit, das Gute im Guten zu sehen, stattdessen wird das Schlechte gepriesen und im Guten gesucht.";
    original.likeCount = 12;
    original.repostCount = 2;
    original.quoteCount = 0;
    original.replyCount = 0;
    await page.setViewportSize({ width: 2545, height: 1313 });
    await page.locator(".bsky-edit-detector-thread-button").click();
    await thread.locator(".tl-empty").waitFor();
    assert.equal(await cards.count(), 1);
    assert.ok((await thread.boundingBox()).width <= 720);
    assert.ok((await thread.boundingBox()).height < 500);
    if (process.env.THREAD_PREVIEW) await thread.screenshot({ path: process.env.THREAD_PREVIEW });
    assert.equal(await thread.locator(".tl-copy").evaluate(el => getComputedStyle(el).fontSize), "16px");
    assert.ok(await thread.evaluate(el => el.scrollHeight <= el.clientHeight));
    await page.setViewportSize({ width: 320, height: 640 });
    assert.ok(await thread.evaluate(el => el.scrollWidth <= el.clientWidth));
    assert.deepEqual(errors, []);
    console.log("PASS: Browser, Cache, Vergleich, Reaktionen, Ausfall und Kartenverlauf.");
  } finally {
    await browser.close();
  }
}

checkBrowser().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
