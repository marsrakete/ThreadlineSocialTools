"use strict";
const assert = require("node:assert/strict");
const path = require("node:path");
const root = path.resolve(__dirname, "../bsky-edit-detector-extension/bsky-edit-detector-extension");
require(path.join(root, "post-versions.js"));
require(path.join(root, "version-view.js"));
const { inspect, load, nextCheck, group } = globalThis.ThreadlinePostVersions;
const { renderHistory, render } = globalThis.ThreadlineVersionView;

/** Prüft Zeitfenster, AppView-Signale, Versionsfolge und eindeutige Antwortzuordnung. Keine Parameter. @returns {Promise<void>} Abschluss der Tests. */
async function checkVersions() {
  const uri = "at://did:plc:test/app.bsky.feed.post/demo";
  const createdAt = "2026-12-15T17:00:00Z";
  const editedAt = "2026-12-15T17:01:00Z";
  const start = Date.parse(createdAt);
  const old = { uri, cid: "old", record: { text: "Originaltext", createdAt } };
  const post = { uri, cid: "current", editedAt, record: { text: "Neu" } };
  assert.equal(inspect({ post }, uri, post.cid).editedAt, editedAt);
  assert.equal(inspect({ post }, uri, old.cid).editedAt, "");
  assert.equal(inspect({ post }, "other", post.cid).editedAt, "");
  assert.equal(inspect(null, uri, post.cid).editedAt, "");
  assert.equal(nextCheck(createdAt, start), start + 60000);
  assert.equal(nextCheck(createdAt, start + 299999), start + 305000);
  assert.equal(nextCheck(createdAt, start + 300000), 0);
  assert.equal(nextCheck("invalid", start), 0);
  const data = { uri, versions: [post, old] };
  const rows = await load(() => data, uri, post.cid);
  assert.deepEqual(rows, [old, post]);
  assert.deepEqual(await load(() => data, uri, old.cid), []);
  assert.deepEqual(await load(() => ({ uri, versions: [post] }), uri, post.cid), [post]);
  assert.deepEqual(await load(() => ({ uri, versions: [post, post] }), uri, post.cid), []);
  assert.deepEqual(await load(() => ({ uri, versions: [post, null] }), uri, post.cid), []);
  assert.deepEqual(await load(() => Promise.reject(new Error("offline")), uri, post.cid), []);
  const thread = { post, replies: [old, post].map(parent => ({ post: { record: { reply: { parent } } } })) };
  const groups = group(thread, post, uri, rows);
  assert.deepEqual(groups.map(item => item.cid), ["old", "current"]);
  assert.equal(groups[0].replies.length, 1);
  assert.equal(groups[0].replies[0].record.reply.parent, old);
  assert.equal(groups[1].replies[0].record.reply.parent, post);
  assert.equal(group(null, post, uri, [post])[0].replies.length, 0);
  assert.deepEqual(group(null, null, uri, []), []);
  assert.equal(renderHistory(null, null, [], String), undefined);
  assert.equal(render(null, [], {}), undefined);
  console.log("PASS: Versionsdaten, Zeitfenster und Antwortzuordnung.");
}

checkVersions().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
