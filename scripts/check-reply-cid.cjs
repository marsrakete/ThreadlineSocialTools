"use strict";
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const contentPath = path.join(__dirname, "../bsky-edit-detector-extension/bsky-edit-detector-extension/content.js");
const content = fs.readFileSync(contentPath, "utf8");
const did = "did:plc:ye5jmhlzzrkagjupeczg6tfg";
const rkey = "3mzxyic7bd22m";
const uri = `at://${did}/app.bsky.feed.post/${rkey}`;
const sourceUrl = `https://bsky.app/profile/vonneudeck.com/post/${rkey}`;

async function inspectPost(readResponse) {
  const context = vm.createContext({
    URL, URLSearchParams, AbortSignal, console,
    BskyEditDetectorConnection: { reportRequest() {} },
    fetch: async (url) => ({ ok: true, status: 200, json: async () => readResponse(new URL(url)) }),
    did, rkey, sourceUrl,
  });
  for (const file of ["post-versions.js", "version-view.js"]) {
    vm.runInContext(fs.readFileSync(path.join(path.dirname(contentPath), file), "utf8"), context);
  }
  const startup = content.indexOf("  const observer = new MutationObserver");
  assert.ok(startup >= 0);
  return vm.runInContext(`${content.slice(0, startup)}
    /** Führt CID-Erkennung und Antwortzuordnung mit einem API-Fixture aus. Keine Parameter. @returns {Promise<object>} Ergebnisdaten für die Assertions. */
    async function inspectFixture() {
      const parsed = { actor: "vonneudeck.com", rkey, sourceUrl };
      const info = await getPostEditInfo(parsed);
      const thread = await getPostThread(info.uri);
      const record = await xrpc("com.atproto.repo.getRecord", { repo: did, collection: "app.bsky.feed.post", rkey });
      return { info, groups: versions.group(thread, record, info.uri, []) };
    }
    return inspectFixture();
  })();`, context);
}

function fixture(parent, threadCid = "current") {
  return (url) => {
    if (url.hostname === "plc.directory") return {};
    if (url.pathname.endsWith("/com.atproto.identity.resolveHandle")) return { did };
    if (url.pathname.endsWith("/com.atproto.repo.getRecord")) {
      return { uri, cid: "current", value: { $type: "app.bsky.feed.post", text: "Aktuelle Fassung" } };
    }
    assert.equal(url.pathname, "/xrpc/app.bsky.feed.getPostThread");
    assert.equal(url.searchParams.get("uri"), uri);
    return {
      thread: {
        post: { uri, cid: threadCid, indexedAt: "2026-11-10T18:00:00Z", record: { text: "Text des Posts\nZweite Zeile" } },
        replies: [
          { post: { indexedAt: "2026-11-10T19:00:00Z", record: { text: "Spätere Antwort", reply: { parent } } } },
          { post: {
            author: { handle: "langer-account.beispiel.bsky.social" },
            indexedAt: "2026-11-10T17:00:00Z",
            record: { text: "Antwort mit <Test> & Text", reply: { parent } },
          } },
        ],
      },
    };
  };
}

async function check() {
  const changed = await inspectPost(fixture({ uri, cid: "previous" }));
  assert.equal(changed.info.isEdited, true);
  assert.equal(changed.groups.length, 2);
  assert.equal(changed.groups[0].cid, "current");
  assert.equal(changed.groups[0].replies.length, 0);
  assert.equal(changed.groups[1].cid, "previous");
  assert.equal(changed.groups[1].view, null);
  assert.equal(changed.groups[1].replies.length, 2);
  assert.equal(changed.groups[1].replies[0].author.handle, "langer-account.beispiel.bsky.social");
  assert.equal(changed.groups[1].replies[0].record.text, "Antwort mit <Test> & Text");
  assert.doesNotMatch(content, /\.innerHTML/);
  const unchanged = await inspectPost(fixture({ uri, cid: "current" }));
  assert.equal(unchanged.info.isEdited, false);
  assert.equal(unchanged.groups.length, 1);
  assert.equal(unchanged.groups[0].replies.length, 2);
  const differentUri = await inspectPost(fixture({ uri: uri + "other", cid: "previous" }));
  assert.equal(differentUri.info.isEdited, false);
  assert.equal(differentUri.groups[0].replies.length, 0);
  const outdatedThread = await inspectPost(fixture({ uri, cid: "previous" }, "outdated-thread"));
  assert.equal(outdatedThread.info.isEdited, false);
  if (process.argv.includes("--live")) {
    const { info, groups } = await inspectPost((url) => JSON.parse(
      execFileSync("curl.exe", ["-fsS", "--max-time", "10", url.href], { encoding: "utf8" })
    ));
    assert.equal(info.isEdited, true);
    const previous = groups.find(item => item.cid.startsWith("bafyreiaxp6vbmgwai"));
    assert.equal(previous.replies.length, 2);
    const texts = previous.replies.map(reply => reply.record.text).join(" ");
    assert.match(texts, /Ist er dann zuhause geblieben/);
    assert.match(texts, /Erich Mühsam war das, nicht Brecht/);
    console.log(`PASS: Live-Post ${sourceUrl} erhält den Fassungsvergleich und zeigt zwei abweichende CID-Referenzen.`);
  }
  console.log("PASS: CID-Vergleich prüft die Post-URI und die aktuelle Record-Fassung.");
}

check().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
