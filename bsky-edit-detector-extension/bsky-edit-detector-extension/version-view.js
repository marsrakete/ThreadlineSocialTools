(() => {
  "use strict";

  const metrics = [
    ["likeCount", "Likes"], ["repostCount", "Reposts"],
    ["replyCount", "Antworten"], ["quoteCount", "Zitate"],
  ];
  const numbers = new Intl.NumberFormat("de-DE");

  /** Beschriftet eine Fassung. @param {number} index Position. @param {number} count Anzahl. @returns {string} Titel. */
  function label(index, count) {
    if (index === count - 1) return "Aktuelle Fassung";
    if (index === 0) return "Original";
    return `Fassung ${index + 1}`;
  }

  /** Formatiert Reaktionen mit unterscheidbaren Null- und Fehlwerten. @param {object} row PostView. @returns {string} Kennzahlen der CID. */
  function counts(row) {
    const parts = [];
    for (const [field, name] of metrics) {
      let value = "–";
      if (Number.isSafeInteger(row[field]) && row[field] >= 0) value = numbers.format(row[field]);
      parts.push(`${name} ${value}`);
    }
    return parts.join(" · ");
  }

  /** Ersetzt den Platzhalter durch Vergleiche aufeinanderfolgender Fassungen. @param {Element} dialog Offener Dialog. @param {Array} rows Chronologische Fassungen. @param {object} helpers Formatierungs- und Vergleichsfunktionen. @returns {void} */
  function render(dialog, rows, helpers) {
    if (!dialog || !Array.isArray(rows) || rows.length < 2) return;
    const { formatDate, diffTokens, renderDiff } = helpers;
    const grid = dialog.querySelector(".bsky-edit-detector-diff-grid");
    const template = document.createElement("template");
    template.id = "threadline-version-pair";
    template.content.appendChild(grid.cloneNode(true));
    for (const panel of template.content.querySelectorAll(".bsky-edit-detector-panel")) {
      const stats = document.createElement("p");
      stats.className = "threadline-version-stats";
      panel.appendChild(stats);
    }
    for (let index = 1; index < rows.length; index++) {
      const pair = template.content.firstElementChild.cloneNode(true);
      const panels = pair.querySelectorAll(".bsky-edit-detector-panel");
      const diff = diffTokens(rows[index - 1].record.text, rows[index].record.text);
      for (let side = 0; side < 2; side++) {
        const position = index - 1 + side;
        const row = rows[position];
        const panel = panels[side];
        const time = formatDate(row.editedAt || row.record.createdAt || row.indexedAt);
        panel.querySelector("h3").textContent = `${label(position, rows.length)} · ${time}`;
        panel.querySelector(".threadline-version-stats").textContent = counts(row);
        let parts = diff.oldParts;
        if (side === 1) parts = diff.newParts;
        renderDiff(panel.querySelector("[data-side]"), parts);
      }
      grid.before(pair);
    }
    grid.remove();
    dialog.querySelector(".bsky-edit-detector-muted").textContent = "Öffentliche Versionshistorie von Bluesky";
    dialog.querySelector(".bsky-edit-detector-note").textContent = "Die Reaktionen beziehen sich auf die jeweilige Fassung. Ein Strich bedeutet, dass die Angabe fehlt.";
    dialog.querySelector(".bsky-edit-detector-legend").hidden = false;
  }

  /** Setzt Wortlaut und Zeitpunkt einer Karte. @param {Element} card Karte. @param {object} view Post oder Antwort. @param {Function} formatDate Zeitformat. @returns {void} */
  function fillCard(card, view, formatDate) {
    const time = card.querySelector("time");
    const stamp = view.editedAt || view.record?.updatedAt || view.record?.createdAt || view.indexedAt;
    if (stamp) time.dateTime = stamp;
    time.textContent = formatDate(stamp);
    card.querySelector(".tl-copy").textContent = view.record?.text || "Kein Text";
  }

  /** Zeigt Antworten einer Fassung in Sechsergruppen. @param {Element} section Antwortbereich. @param {HTMLTemplateElement} template Antwortvorlage. @param {Array} replies Zugeordnete Antworten. @param {Function} formatDate Zeitformat. @returns {void} */
  function renderReplies(section, template, replies, formatDate) {
    if (!replies.length) return;
    section.hidden = false;
    const size = 6;
    const [back, range, next] = section.querySelector("nav").children;
    const list = section.querySelector("ol");
    let offset = 0;
    /** Wechselt den sichtbaren Antwortbereich. @param {number} delta Verschiebung. @returns {void} */
    function show(delta) {
      offset += delta;
      const end = Math.min(offset + size, replies.length);
      back.hidden = next.hidden = replies.length <= size;
      back.disabled = offset === 0;
      next.disabled = end === replies.length;
      range.textContent = `${replies.length} direkte Antworten`;
      if (replies.length === 1) range.textContent = "1 direkte Antwort";
      if (replies.length > size) range.textContent = `Antworten ${offset + 1}–${end} von ${replies.length}`;
      list.replaceChildren();
      for (const reply of replies.slice(offset, end)) {
        const card = template.content.firstElementChild.cloneNode(true);
        card.querySelector("strong").textContent = `@${reply.author?.handle || "unbekannt"}`;
        fillCard(card, reply, formatDate);
        list.appendChild(card);
      }
    }
    back.addEventListener("click", () => show(-size));
    next.addEventListener("click", () => show(size));
    show(0);
  }

  /** Zeichnet den Verlauf ohne Skalierung der Schrift. @param {Element} target Dialoginhalt. @param {Document} templates Vorlagen. @param {Array} groups Fassungen und Antworten. @param {Function} formatDate Zeitformat. @returns {void} */
  function renderHistory(target, templates, groups, formatDate) {
    if (!target || !Array.isArray(groups)) return;
    const history = target.querySelector(".tl-history");
    const count = groups.filter(item => item.view).length;
    history.replaceChildren();
    target.querySelector(".tl-empty").hidden = groups.some(item => item.replies.length);
    for (const [index, item] of groups.entries()) {
      const card = templates.getElementById("thread-version").content.firstElementChild.cloneNode(true);
      const title = card.querySelector("h3");
      const stats = card.querySelector("footer");
      if (item.view) {
        title.textContent = label(index, count);
        card.dataset.kind = "edit";
        if (!index && count > 1) card.dataset.kind = "original";
        if (count === 1 && !item.view.editedAt) card.dataset.kind = "current";
        fillCard(card, item.view, formatDate);
        if (metrics.some(([field]) => Number.isSafeInteger(item.view[field]))) stats.textContent = counts(item.view);
      } else {
        card.dataset.kind = "unknown";
        title.textContent = "Referenzierte Fassung";
        card.querySelector("time").textContent = "Zeitpunkt unbekannt";
        card.querySelector(".tl-copy").textContent = "Der frühere Wortlaut ist nicht verfügbar.";
      }
      stats.hidden = !stats.textContent;
      card.querySelector("details").hidden = false;
      card.querySelector("code").textContent = item.cid;
      renderReplies(card.querySelector(".tl-replies"), templates.getElementById("thread-reply"), item.replies, formatDate);
      history.appendChild(card);
    }
  }

  globalThis.ThreadlineVersionView = Object.freeze({ render, renderHistory });
})();
