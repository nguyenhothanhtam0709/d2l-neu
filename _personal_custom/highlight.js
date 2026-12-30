(() => {
  const main = document.querySelector("main#quarto-document-content, main.content");
  if (!main) return;

  const colors = ["yellow", "green", "blue", "purple", "pink"];
  const page = location.pathname.replace(/\/$/, "/index.html");
  const api = "/_personal-highlight/api?page=" + encodeURIComponent(page);
  const excluded = [
    "script", "style", "button", "textarea", "svg", ".math", "mjx-container",
    ".MathJax", ".anchorjs-link", "nav", ".d2l-share-bottom", "#d2l-discourse-embed"
  ].join(", ");
  let items = [];
  let active = null;
  let busy = false;
  let ready = false;
  let selectionTimer;
  const formulas = new Map();

  const panel = document.createElement("div");
  panel.id = "ph-panel";
  panel.hidden = true;
  panel.setAttribute("role", "group");
  panel.setAttribute("aria-label", "Personal highlight");
  panel.innerHTML = `
    <div class="ph-row">
      ${colors.map(color => `<button type="button" class="ph-color" data-color="${color}" aria-label="${color}" title="${color}" aria-pressed="false"></button>`).join("")}
      <button type="button" data-action="note">Note</button>
      <button type="button" data-action="delete" hidden>Delete</button>
      <button type="button" data-action="close" aria-label="Close">×</button>
    </div>
    <div class="ph-editor" hidden>
      <textarea rows="3" aria-label="Note" placeholder="Write a note…"></textarea>
      <button type="button" data-action="save">Save note</button>
    </div>
    <div class="ph-message" role="status"></div>`;
  document.body.append(panel);
  const editor = panel.querySelector(".ph-editor");
  const note = panel.querySelector("textarea");
  const message = panel.querySelector(".ph-message");
  const deleteButton = panel.querySelector('[data-action="delete"]');

  function collectFormulas() {
    const mathDocument = window.MathJax?.startup?.document;
    for (const item of mathDocument?.getMathItemsWithin(main) || []) {
      const root = item.typesetRoot;
      if (!root) continue;
      const element = root.closest(".math") || root;
      const source = item.math.trim();
      formulas.set(element, item.display ? `\\[${source}\\]` : `\\(${source}\\)`);
    }
    // Quarto places the original TeX inside .math if MathJax is unavailable.
    for (const element of main.querySelectorAll(".math")) {
      if (!formulas.has(element) && !element.querySelector("mjx-container, .MathJax")) {
        const source = element.textContent.trim();
        const match = source.match(/^\\([([])([\s\S]*)\\([)\]])$/);
        if (match) formulas.set(element, `\\${match[1]}${match[2].trim()}\\${match[3]}`);
        else if (source) formulas.set(element, source);
      }
    }
  }

  function textIndex(includeMath = false) {
    const walker = document.createTreeWalker(main, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (node.nodeType === Node.ELEMENT_NODE) {
          if (includeMath && formulas.has(node)) return NodeFilter.FILTER_ACCEPT;
          return node.matches(excluded) || formulas.has(node)
            ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP;
        }
        return node.parentElement.closest(excluded) || formulas.has(node.parentElement)
          ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT;
      }
    });
    let text = "";
    const nodes = [];
    while (walker.nextNode()) {
      const node = walker.currentNode;
      const math = formulas.has(node);
      const value = math ? formulas.get(node) : node.data;
      nodes.push({ node, math, start: text.length, end: text.length + value.length });
      text += value;
      // Formula contents are excluded by the filter (including rendered glyphs).
    }
    return { text, nodes };
  }

  // Resolve by exact quote plus surrounding context. Avoid guessing between
  // repeated quotations after the source text has changed.
  function locate(item, text) {
    const matches = [];
    let start = text.indexOf(item.quote);
    while (start !== -1) {
      const end = start + item.quote.length;
      let score = 0;
      const before = text.slice(Math.max(0, start - item.prefix.length), start);
      const after = text.slice(end, end + item.suffix.length);
      for (let i = 1; i <= Math.min(before.length, item.prefix.length); i++) {
        if (before.at(-i) !== item.prefix.at(-i)) break;
        score++;
      }
      for (let i = 0; i < Math.min(after.length, item.suffix.length); i++) {
        if (after[i] !== item.suffix[i]) break;
        score++;
      }
      matches.push({ start, end, score });
      start = text.indexOf(item.quote, start + 1);
    }
    matches.sort((a, b) => b.score - a.score);
    if (matches.length === 1 || (matches.length > 1 && matches[0].score > matches[1].score)) {
      return matches[0];
    }
    return matches.find(match => match.start === item.start &&
      match.score === item.prefix.length + item.suffix.length) || null;
  }

  function segments(range, nodes) {
    return nodes.flatMap(entry => {
      const from = Math.max(range.start, entry.start) - entry.start;
      const to = Math.min(range.end, entry.end) - entry.start;
      return from < to ? [{ node: entry.node, math: entry.math, from,
        to }] : [];
    });
  }

  function overlaps(left, right) {
    return left.some(a => right.some(b => a.node === b.node &&
      (a.math || a.from < b.to && b.from < a.to)));
  }

  function resolved(item, index) {
    const range = locate(item, index.text);
    return range ? segments(range, index.nodes) : [];
  }

  function render() {
    const parents = new Set();
    for (const mark of main.querySelectorAll(".ph-mark")) {
      if (formulas.has(mark)) {
        mark.classList.remove("ph-mark", "ph-math-mark", "ph-note-mark");
        delete mark.dataset.id;
        delete mark.dataset.color;
        mark.removeAttribute("title");
      } else {
        parents.add(mark.parentNode);
        mark.replaceWith(...mark.childNodes);
      }
    }
    for (const parent of parents) parent.normalize();

    const plain = textIndex();
    const math = textIndex(true);
    const painted = [];
    for (const item of items) {
      const parts = resolved(item, item.anchor === "math" ? math : plain);
      if (!parts.length || overlaps(parts, painted)) continue;
      parts.forEach((part, i) => painted.push({ ...part, item, last: i === parts.length - 1 }));
    }
    // Split each text node from right to left. MathJax DOM remains intact.
    painted.sort((a, b) => b.from - a.from);
    for (const { node, math, from, to, item, last } of painted) {
      let mark = node;
      if (!math) {
        node.splitText(to);
        const selected = node.splitText(from);
        mark = document.createElement("mark");
        selected.replaceWith(mark);
        mark.append(selected);
      }
      mark.classList.add("ph-mark");
      if (math) mark.classList.add("ph-math-mark");
      mark.dataset.id = item.id;
      mark.dataset.color = item.color;
      if (last && item.note) {
        mark.classList.add("ph-note-mark");
        mark.title = item.note;
      }
    }
  }

  function anchorFor(index, start, end, rect, includeMath) {
    const quote = index.text.slice(start, end);
    if (!quote.trim() || quote.length > 20000) return null;
    return {
      start, quote,
      prefix: index.text.slice(Math.max(0, start - 80), start),
      suffix: index.text.slice(end, end + 80),
      ...(includeMath ? { anchor: "math" } : {}),
      rect
    };
  }

  function selectedAnchor() {
    const selection = getSelection();
    if (!selection || selection.isCollapsed || !selection.rangeCount) return null;
    const range = selection.getRangeAt(0);
    if (!main.contains(range.startContainer) || !main.contains(range.endContainer)) return null;
    const includeMath = [...formulas.keys()].some(node => range.intersectsNode(node));
    const index = textIndex(includeMath);
    const matching = index.nodes.filter(({ node }) => range.intersectsNode(node));
    if (!matching.length) return null;
    const first = matching[0], last = matching.at(-1);
    const start = first.start + (!first.math && range.startContainer === first.node ? range.startOffset : 0);
    const end = last.start + (!last.math && range.endContainer === last.node ? range.endOffset : last.end - last.start);
    return anchorFor(index, start, end, range.getBoundingClientRect(), includeMath);
  }

  function position(rect) {
    const margin = 8;
    panel.style.left = Math.max(margin, Math.min(rect.left, innerWidth - panel.offsetWidth - margin)) + "px";
    const above = rect.top - panel.offsetHeight - margin;
    panel.style.top = Math.max(margin, Math.min(
      above >= margin ? above : rect.bottom + margin,
      innerHeight - panel.offsetHeight - margin
    )) + "px";
  }

  function show(item, rect, openNote = false) {
    active = { ...item, rect };
    panel.hidden = false;
    editor.hidden = !openNote;
    deleteButton.hidden = !item.id;
    note.value = item.note || "";
    message.textContent = "";
    for (const button of panel.querySelectorAll(".ph-color")) {
      button.setAttribute("aria-pressed", String(button.dataset.color === item.color));
    }
    position(rect);
  }

  function close() {
    panel.hidden = true;
    active = null;
  }

  function showSelection() {
    if (!ready || busy || !editor.hidden && !panel.hidden) return;
    const anchor = selectedAnchor();
    if (!anchor) return;
    showAnchor(anchor);
  }

  function showAnchor(anchor) {
    if (!anchor) return;
    const plain = textIndex();
    const math = textIndex(true);
    const parts = resolved(anchor, anchor.anchor === "math" ? math : plain);
    const existing = items.find(item => overlaps(parts,
      resolved(item, item.anchor === "math" ? math : plain)));
    show(existing || { ...anchor, color: "yellow", note: "" }, anchor.rect, false);
  }

  async function request(method = "GET", data) {
    const response = await fetch(api, {
      method, cache: "no-store",
      ...(data ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) } : {})
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Could not save highlight");
    return result;
  }

  async function save(changes, remove = false) {
    if (busy || !active) return;
    const { rect, ...item } = { ...active, ...changes };
    busy = true;
    panel.querySelectorAll("button").forEach(button => button.disabled = true);
    try {
      const result = await request(remove ? "DELETE" : "POST", item);
      items = items.filter(entry => entry.id !== item.id);
      if (result) items.push(result);
      getSelection()?.removeAllRanges();
      render();
      close();
    } catch (error) {
      message.textContent = error.message;
    } finally {
      busy = false;
      panel.querySelectorAll("button").forEach(button => button.disabled = false);
    }
  }

  // Keep the original text selection until a toolbar action is chosen.
  panel.addEventListener("pointerdown", event => {
    if (event.target.closest("button")) event.preventDefault();
  });
  panel.addEventListener("click", event => {
    const button = event.target.closest("button");
    if (!button || !active) return;
    if (button.dataset.color) {
      save({ color: button.dataset.color, note: note.value });
    } else if (button.dataset.action === "note") {
      editor.hidden = false;
      position(active.rect);
      note.focus();
    } else if (button.dataset.action === "save") {
      save({ note: note.value });
    } else if (button.dataset.action === "delete") {
      save({}, true);
    } else if (button.dataset.action === "close") {
      close();
      getSelection()?.removeAllRanges();
    }
  });

  document.addEventListener("selectionchange", () => {
    clearTimeout(selectionTimer);
    selectionTimer = setTimeout(showSelection, 180);
  });
  document.addEventListener("pointerup", event => {
    if (!panel.contains(event.target)) {
      clearTimeout(selectionTimer);
      selectionTimer = setTimeout(showSelection, 100);
    }
  });
  document.addEventListener("click", event => {
    if (panel.contains(event.target) || busy || !ready) return;
    const mark = event.target.closest(".ph-mark");
    if (mark && getSelection()?.isCollapsed) {
      const item = items.find(entry => entry.id === mark.dataset.id);
      if (item) {
        event.preventDefault();
        show(item, mark.getBoundingClientRect(), Boolean(item.note));
      }
    } else if (getSelection()?.isCollapsed) {
      const formula = event.target.closest(".math, mjx-container");
      const element = formula && (formulas.has(formula) ? formula : formula.closest(".math"));
      if (element && formulas.has(element)) {
        const index = textIndex(true);
        const entry = index.nodes.find(node => node.node === element);
        if (entry) showAnchor(anchorFor(index, entry.start, entry.end, element.getBoundingClientRect(), true));
        return;
      }
      close();
    }
  });
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && !busy) close();
  });
  window.addEventListener("resize", () => {
    if (active) position(active.rect);
  });

  Promise.all([request(), Promise.resolve(window.MathJax?.startup?.promise).catch(console.warn)])
    .then(([data]) => {
      collectFormulas();
      items = data;
      render();
      ready = true;
    }).catch(error => {
      console.error("Personal highlights:", error);
    });
})();
