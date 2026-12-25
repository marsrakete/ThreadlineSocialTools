(() => {
  "use strict";

  const editWindow = 5 * 60 * 1000;
  const refreshInterval = 60 * 1000;

  /** Prüft die aktuelle Thread-Fassung und direkte Antwortbezüge. @param {object} thread Öffentlicher Thread. @param {string} uri Post-Adresse. @param {string} cid Record-CID. @returns {object} Bestätigter Zeitpunkt oder indirekter Hinweis. */
  function inspect(thread, uri, cid) {
    const result = { editedAt: "", differentReply: false };
    const post = thread?.post;
    if (!uri || !cid || post?.uri !== uri || post.cid !== cid) return result;
    if (typeof post.editedAt === "string" && Number.isFinite(Date.parse(post.editedAt))) {
      result.editedAt = post.editedAt;
    }
    if (Array.isArray(thread.replies)) {
      for (const reply of thread.replies) {
        const parent = reply?.post?.record?.reply?.parent;
        if (parent?.uri === uri && typeof parent.cid === "string" && parent.cid && parent.cid !== cid) {
          result.differentReply = true;
          break;
        }
      }
    }
    return result;
  }

  /** Plant eine letzte Kontrolle kurz nach Ende des Zeitfensters. @param {string} createdAt Erstellung. @param {number} now Prüfzeit in Millisekunden. @returns {number} Nächster Prüfzeitpunkt oder 0 bei älteren Posts. */
  function nextCheck(createdAt, now) {
    const start = Date.parse(createdAt);
    if (!Number.isFinite(start) || start > now || now >= start + editWindow) return 0;
    if (now + refreshInterval >= start + editWindow) return start + editWindow + 5000;
    return now + refreshInterval;
  }

  /** Lädt nur eine vollständig zum Record passende Historie. @param {Function} xrpc Öffentliche API. @param {string} uri Post-Adresse. @param {string} cid Aktuelle CID. @returns {Promise<Array>} Fassungen vom Original bis heute oder leere Liste bei fehlender Zuordnung. */
  async function load(xrpc, uri, cid) {
    if (!uri || !cid) return [];
    try {
      const data = await xrpc("app.bsky.feed.getPostVersions", { uri }, AbortSignal.timeout(5000));
      const rows = data?.versions;
      if (data?.uri !== uri || !Array.isArray(rows) || rows[0]?.cid !== cid) return [];
      const seen = new Set();
      for (const row of rows) {
        if (row?.uri !== uri || typeof row.cid !== "string" || !row.cid || seen.has(row.cid)) return [];
        if (typeof row.record?.text !== "string") return [];
        seen.add(row.cid);
      }
      return rows.slice().reverse();
    } catch {
      return [];
    }
  }

  /** Sortiert Antworten mit fehlenden Zeitangaben ans Ende. @param {object} post PostView. @returns {number} Zeitstempel oder größter Sortierwert. */
  function replyTime(post) {
    const time = Date.parse(post.record?.createdAt || post.indexedAt);
    if (Number.isFinite(time)) return time;
    return Number.MAX_SAFE_INTEGER;
  }

  /** Gruppiert direkte Antworten nach vollständiger Parent-CID. @param {object} thread Öffentlicher Thread. @param {object} record Aktueller Record. @param {string} uri Post-Adresse. @param {Array} rows Validierte Fassungen in zeitlicher Folge. @returns {Array} Fassungen mit Antworten, danach unbekannte Bezüge. */
  function group(thread, record, uri, rows) {
    if (!uri || !record?.cid) return [];
    const groups = new Map();
    if (Array.isArray(rows)) {
      for (const row of rows) {
        if (row?.uri !== uri || !row.cid) continue;
        groups.set(row.cid, { cid: row.cid, view: row, replies: [] });
      }
    }
    if (!groups.has(record.cid)) {
      const view = { record: record.value || {} };
      if (thread?.post?.uri === uri && thread.post.cid === record.cid) {
        view.editedAt = thread.post.editedAt;
        view.indexedAt = thread.post.indexedAt;
      }
      groups.set(record.cid, { cid: record.cid, view, replies: [] });
    }
    if (Array.isArray(thread?.replies)) {
      for (const reply of thread.replies) {
        const parent = reply?.post?.record?.reply?.parent;
        if (parent?.uri !== uri || typeof parent.cid !== "string" || !parent.cid) continue;
        if (!groups.has(parent.cid)) groups.set(parent.cid, { cid: parent.cid, view: null, replies: [] });
        groups.get(parent.cid).replies.push(reply.post);
      }
    }
    for (const item of groups.values()) item.replies.sort((a, b) => replyTime(a) - replyTime(b));
    return Array.from(groups.values());
  }

  globalThis.ThreadlinePostVersions = Object.freeze({ inspect, nextCheck, load, group });
})();
