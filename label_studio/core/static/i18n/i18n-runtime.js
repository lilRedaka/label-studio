/**
 * Non-invasive runtime i18n engine for Label Studio.
 *
 * Design principles:
 * - Zero edits to React/frontend source files to keep upstream git merges conflict-free.
 * - Mutates Text.nodeValue in place (never wraps or replaces Text nodes) for React 18 safety.
 * - Strictly excludes user content, annotation canvases (NER/RichText/Paragraphs/Chat/Table),
 *   Data Manager task data rows, code editors, inputs, project titles, and filenames.
 * - Preserves original English text/attributes in WeakMaps for instant live language toggling.
 */
(function initLabelStudioI18n(globalScope) {
  "use strict";

  if (globalScope.LabelStudioI18n && globalScope.LabelStudioI18n.__initialized) {
    return;
  }

  var STORAGE_KEY = "ls-i18n-lang";
  var DEFAULT_LANG = "zh-CN";
  var SUPPORTED_LANGS = ["zh-CN", "en"];

  // Attributes on DOM elements that carry user-facing UI copy.
  var TRANSLATABLE_ATTRS = ["placeholder", "title", "aria-label", "alt"];

  // HTML tag names whose text descendants must never be translated.
  var IGNORED_TAGS = new Set([
    "SCRIPT",
    "STYLE",
    "NOSCRIPT",
    "TEMPLATE",
    "TEXTAREA",
    "CODE",
    "PRE",
    "KBD",
    "SAMP",
    "VAR",
    "SVG",
    "MATH",
    "IFRAME",
    "CANVAS",
    "VIDEO",
    "AUDIO",
  ]);

  // CSS selectors for containers holding user data, annotation canvases, code editors,
  // project titles, uploaded filenames, or explicit opt-out markers.
  // Both `lsf-` (Vite build) and `ls-` (fallback/test) BEM prefixes are covered.
  var PROTECTED_SELECTORS = [
    "[data-i18n-ignore]",
    "[translate='no']",
    ".notranslate",
    "[contenteditable='true']",
    "[contenteditable='']",
    // Labeling Editor annotation canvas & user-defined object/control content
    ".lsf-main-view__annotation",
    ".ls-main-view__annotation",
    ".lsf-object",
    ".ls-object",
    ".htx-richtext",
    ".htx-text",
    ".lsf-richtext",
    ".ls-richtext",
    ".lsf-paragraphs",
    ".ls-paragraphs",
    ".lsf-chat",
    ".ls-chat",
    ".lsf-outliner-item__text",
    ".ls-outliner-item__text",
    ".lsf-region-item__text",
    ".ls-region-item__text",
    ".lsf-entity__text",
    ".ls-entity__text",
    ".lsf-comment-item__text",
    ".ls-comment-item__text",
    // Code editors & XML/JSON viewers
    ".cm-editor",
    ".CodeMirror",
    ".lsf-code-editor",
    ".ls-code-editor",
    "[data-testid='code-editor']",
    // Data Manager task data rows (headers, filters, toolbars, modals remain translated)
    "[data-testid='table-row']",
    // User-authored project names/descriptions, uploaded filenames, user identity widgets
    ".lsf-project-card__title-text",
    ".ls-project-card__title-text",
    ".lsf-project-card__description",
    ".ls-project-card__description",
    ".lsf-upload_page__file-name",
    ".ls-upload_page__file-name",
    ".lsf-userpic",
    ".ls-userpic",
    "[data-testid='userpic']",
    ".lsf-menu-header__user",
    ".ls-menu-header__user",
  ].join(",");

  var SKIP_NUMERIC_RE = /^[\d\s.,:%+\-/#()[\]×x*=_<>|@]+$/;
  var HAS_CJK_RE = /[\u3400-\u9fff]/;
  var HAS_LATIN_RE = /[A-Za-z]/;
  var WHITESPACE_RE = /\s+/g;

  // Per-language registries: exact Map, lowercase multi-word fallback Map, regex pattern list
  var dictionaries = Object.create(null);
  var lowerDictionaries = Object.create(null);
  var patternLists = Object.create(null);

  // WeakMaps preserving originals for live switching & loop prevention
  var textOriginals = new WeakMap();
  var attrOriginals = new WeakMap();

  var originalDocTitle = null;
  var lastTranslatedDocTitle = null;

  var currentLang = DEFAULT_LANG;
  var observer = null;
  var isApplying = false;
  var dirtyNodes = new Set();
  var titleDirty = false;
  var flushScheduled = false;
  var switcherEl = null;

  function ensureLocaleStore(lang) {
    if (!Object.hasOwn(dictionaries, lang)) {
      dictionaries[lang] = new Map();
      lowerDictionaries[lang] = new Map();
      patternLists[lang] = [];
    }
  }

  function normalizeLang(raw) {
    if (!raw || typeof raw !== "string") return null;
    var val = raw.trim().toLowerCase();
    if (val === "zh" || val === "zh-cn" || val === "zh_cn" || val === "zh-hans" || val === "cn") {
      return "zh-CN";
    }
    if (val === "en" || val === "en-us" || val === "en_us" || val === "en-gb") {
      return "en";
    }
    return null;
  }

  function normalizeKey(str) {
    return str
      .replace(WHITESPACE_RE, " ")
      .replace(/[\u2018\u2019]/g, "'")
      .replace(/[\u201C\u201D]/g, '"')
      .trim();
  }

  function resolveInitialLang() {
    // 1. URL query parameter (?lang=zh-CN or ?lang=en)
    try {
      if (globalScope.location && globalScope.location.search) {
        var params = new URLSearchParams(globalScope.location.search);
        var queryLang = normalizeLang(params.get("lang"));
        if (queryLang) {
          saveLang(queryLang);
          return queryLang;
        }
      }
    } catch (_err) {
      // Ignore URL parsing errors in restricted environments
    }

    // 2. Persisted user preference in localStorage
    try {
      var saved = normalizeLang(globalScope.localStorage && globalScope.localStorage.getItem(STORAGE_KEY));
      if (saved) return saved;
    } catch (_err) {
      // Ignore storage access errors (private mode / sandbox)
    }

    // 3. Explicit host config override
    var configLang = normalizeLang(globalScope.LS_I18N_CONFIG && globalScope.LS_I18N_CONFIG.defaultLang);
    if (configLang) return configLang;

    // 4. Default to Simplified Chinese
    return DEFAULT_LANG;
  }

  function saveLang(lang) {
    try {
      if (globalScope.localStorage) {
        globalScope.localStorage.setItem(STORAGE_KEY, lang);
      }
    } catch (_err) {
      // Ignore storage errors
    }
  }

  function registerDictionary(lang, entries) {
    var normalizedLang = normalizeLang(lang) || lang;
    if (!entries || typeof entries !== "object") return;
    ensureLocaleStore(normalizedLang);
    var exactMap = dictionaries[normalizedLang];
    var lowerMap = lowerDictionaries[normalizedLang];
    var keys = Object.keys(entries);
    for (var i = 0; i < keys.length; i++) {
      var rawKey = keys[i];
      var val = entries[rawKey];
      if (typeof val !== "string" || !val) continue;
      var normKey = normalizeKey(rawKey);
      if (!normKey) continue;
      exactMap.set(normKey, val);
      // Case-insensitive fallback only for multi-word phrases or 5+ char words to avoid false hits
      if (normKey.indexOf(" ") !== -1 || normKey.length >= 5) {
        var lowerKey = normKey.toLowerCase();
        if (!lowerMap.has(lowerKey)) {
          lowerMap.set(lowerKey, val);
        }
      }
    }
  }

  function registerPatterns(lang, patterns) {
    var normalizedLang = normalizeLang(lang) || lang;
    if (!Array.isArray(patterns)) return;
    ensureLocaleStore(normalizedLang);
    var list = patternLists[normalizedLang];
    for (var i = 0; i < patterns.length; i++) {
      var item = patterns[i];
      if (item && item.regex instanceof RegExp && (typeof item.replace === "string" || typeof item.replace === "function")) {
        list.push(item);
      }
    }
  }

  function lookupExact(lang, norm) {
    var exactMap = dictionaries[lang];
    if (!exactMap) return null;

    var hit = exactMap.get(norm);
    if (hit !== undefined) return hit;

    // Ellipsis normalization: "..." <-> "…"
    if (norm.indexOf("…") !== -1) {
      hit = exactMap.get(norm.replace(/…/g, "..."));
      if (hit !== undefined) return hit;
    } else if (norm.indexOf("...") !== -1) {
      hit = exactMap.get(norm.replace(/\.\.\./g, "…"));
      if (hit !== undefined) return hit;
    }

    // Trailing colon handling: "Annotator:" -> lookup "Annotator" + "："
    if (norm.length > 2 && norm.endsWith(":")) {
      var withoutColon = norm.slice(0, -1).trim();
      hit = exactMap.get(withoutColon);
      if (hit !== undefined) return hit + "：";
    }

    // Lowercase fallback for multi-word phrases
    var lowerMap = lowerDictionaries[lang];
    if (lowerMap && (norm.indexOf(" ") !== -1 || norm.length >= 5)) {
      hit = lowerMap.get(norm.toLowerCase());
      if (hit !== undefined) return hit;
    }

    return null;
  }

  function translateText(raw, lang) {
    var targetLang = lang || currentLang;
    if (targetLang === "en" || typeof raw !== "string" || !raw) {
      return raw;
    }

    var trimmed = raw.trim();
    if (!trimmed || !HAS_LATIN_RE.test(trimmed) || SKIP_NUMERIC_RE.test(trimmed)) {
      return raw;
    }
    // Already contains CJK characters (avoid double-translating mixed or already-translated strings)
    if (HAS_CJK_RE.test(trimmed)) {
      return raw;
    }

    var norm = normalizeKey(trimmed);
    var translated = lookupExact(targetLang, norm);

    if (translated === null) {
      var patterns = patternLists[targetLang];
      if (patterns && patterns.length > 0) {
        for (var i = 0; i < patterns.length; i++) {
          var p = patterns[i];
          if (p.regex.test(norm)) {
            var candidate = norm.replace(p.regex, p.replace);
            if (candidate !== norm) {
              translated = candidate;
              break;
            }
          }
        }
      }
    }

    if (translated === null || translated === norm) {
      return raw;
    }

    // Preserve exact leading and trailing whitespace so inline JSX spacing stays intact
    var leadingMatch = raw.match(/^\s*/);
    var trailingMatch = raw.match(/\s*$/);
    var leading = leadingMatch ? leadingMatch[0] : "";
    var trailing = trailingMatch ? trailingMatch[0] : "";
    return leading + translated + trailing;
  }

  function isElementProtected(el) {
    if (!el || el.nodeType !== 1) return false;
    if (IGNORED_TAGS.has(el.tagName)) return true;
    if (typeof el.closest === "function") {
      try {
        if (el.closest(PROTECTED_SELECTORS)) return true;
      } catch (_err) {
        // Ignore invalid selector in non-standard DOM shims
      }
    }
    return false;
  }

  function isTextNodeProtected(textNode) {
    var parent = textNode && textNode.parentElement;
    if (!parent) return true;
    return isElementProtected(parent);
  }

  function processTextNode(textNode) {
    if (!textNode || textNode.nodeType !== 3) return;
    if (isTextNodeProtected(textNode)) return;

    var currentVal = textNode.nodeValue;
    if (typeof currentVal !== "string") return;

    var record = textOriginals.get(textNode);

    if (currentLang === "en") {
      if (record && currentVal === record.translated) {
        textNode.nodeValue = record.orig;
      }
      return;
    }

    // Target language is zh-CN
    if (record) {
      if (currentVal === record.translated) {
        return; // Already translated and unchanged
      }
      // Underlying framework updated the English text; record the new original
      record.orig = currentVal;
    } else {
      record = { orig: currentVal, translated: currentVal };
    }

    var nextVal = translateText(record.orig, currentLang);
    if (nextVal !== record.orig) {
      record.translated = nextVal;
      textOriginals.set(textNode, record);
      if (textNode.nodeValue !== nextVal) {
        textNode.nodeValue = nextVal;
      }
    } else if (textOriginals.has(textNode)) {
      record.translated = record.orig;
    }
  }

  function processElementAttributes(el) {
    if (!el || el.nodeType !== 1) return;
    if (IGNORED_TAGS.has(el.tagName)) return;
    if (isElementProtected(el)) return;

    var attrsToCheck = TRANSLATABLE_ATTRS;
    var isSubmitOrButtonInput =
      el.tagName === "INPUT" && (el.type === "submit" || el.type === "button" || el.type === "reset");

    var attrMap = attrOriginals.get(el);

    for (var i = 0; i < attrsToCheck.length; i++) {
      processSingleAttr(el, attrsToCheck[i], attrMap);
    }
    if (isSubmitOrButtonInput) {
      processSingleAttr(el, "value", attrMap);
    }
  }

  function processSingleAttr(el, attrName, existingMap) {
    if (!el.hasAttribute || !el.hasAttribute(attrName)) return;
    var currentVal = el.getAttribute(attrName);
    if (typeof currentVal !== "string" || !currentVal) return;

    var map = existingMap || attrOriginals.get(el);
    var record = map ? map.get(attrName) : null;

    if (currentLang === "en") {
      if (record && currentVal === record.translated) {
        el.setAttribute(attrName, record.orig);
      }
      return;
    }

    if (record) {
      if (currentVal === record.translated) return;
      record.orig = currentVal;
    } else {
      record = { orig: currentVal, translated: currentVal };
    }

    var nextVal = translateText(record.orig, currentLang);
    if (nextVal !== record.orig) {
      record.translated = nextVal;
      if (!map) {
        map = new Map();
        attrOriginals.set(el, map);
      }
      map.set(attrName, record);
      if (el.getAttribute(attrName) !== nextVal) {
        el.setAttribute(attrName, nextVal);
      }
    } else if (map && map.has(attrName)) {
      record.translated = record.orig;
    }
  }

  function translateDocumentTitle() {
    var doc = globalScope.document;
    if (!doc || typeof doc.title !== "string") return;
    var title = doc.title;

    if (currentLang === "en") {
      if (originalDocTitle !== null && title === lastTranslatedDocTitle) {
        doc.title = originalDocTitle;
      }
      return;
    }

    if (title !== lastTranslatedDocTitle) {
      originalDocTitle = title;
    }

    if (!originalDocTitle) return;

    // Translate pipe-separated segments (e.g. "MyProject | Annotation Settings | Label Studio")
    var parts = originalDocTitle.split(" | ");
    var changed = false;
    var translatedParts = parts.map(function (part) {
      var t = translateText(part, currentLang);
      if (t !== part) changed = true;
      return t;
    });

    if (changed) {
      var nextTitle = translatedParts.join(" | ");
      lastTranslatedDocTitle = nextTitle;
      if (doc.title !== nextTitle) {
        doc.title = nextTitle;
      }
    }
  }

  function walkAndTranslate(root) {
    if (!root) return;
    var doc = globalScope.document;
    if (!doc) return;

    if (root.nodeType === 3) {
      processTextNode(root);
      return;
    }

    if (root.nodeType === 1) {
      if (isElementProtected(root)) return;
      processElementAttributes(root);
    }

    // Traverse descendants using TreeWalker when available, with manual DFS fallback
    if (typeof doc.createTreeWalker === "function") {
      var walker = doc.createTreeWalker(root, 5 /* SHOW_ELEMENT | SHOW_TEXT */, {
        acceptNode: function (node) {
          if (node.nodeType === 1) {
            if (IGNORED_TAGS.has(node.tagName)) return 2; // FILTER_REJECT (skips subtree)
            if (typeof node.matches === "function") {
              try {
                if (node.matches(PROTECTED_SELECTORS)) return 2; // FILTER_REJECT
              } catch (_err) {
                // ignore
              }
            }
            return 1; // FILTER_ACCEPT
          }
          return 1;
        },
      });

      var current;
      while ((current = walker.nextNode())) {
        if (current.nodeType === 3) {
          processTextNode(current);
        } else if (current.nodeType === 1) {
          processElementAttributes(current);
        }
      }
      return;
    }

    // Fallback recursive traversal (e.g. lightweight DOM shims in unit tests)
    var children = root.childNodes || [];
    for (var i = 0; i < children.length; i++) {
      var child = children[i];
      if (child.nodeType === 3) {
        processTextNode(child);
      } else if (child.nodeType === 1 && !isElementProtected(child)) {
        walkAndTranslate(child);
      }
    }
  }

  function flushDirtyNodes() {
    flushScheduled = false;
    if (dirtyNodes.size === 0 && !titleDirty) return;

    var nodes = Array.from(dirtyNodes);
    dirtyNodes.clear();
    titleDirty = false;

    isApplying = true;
    try {
      for (var i = 0; i < nodes.length; i++) {
        var node = nodes[i];
        if (!node || !node.isConnected) continue;
        walkAndTranslate(node);
      }
      translateDocumentTitle();
      ensureSwitcherMounted();
    } finally {
      isApplying = false;
    }
  }

  function scheduleFlush() {
    if (flushScheduled) return;
    flushScheduled = true;
    if (typeof globalScope.queueMicrotask === "function") {
      globalScope.queueMicrotask(flushDirtyNodes);
    } else {
      Promise.resolve().then(flushDirtyNodes);
    }
  }

  function handleMutations(records) {
    if (isApplying) return;

    for (var i = 0; i < records.length; i++) {
      var rec = records[i];
      if (rec.type === "characterData") {
        if (rec.target && rec.target.nodeType === 3) {
          if (rec.target.parentNode && rec.target.parentNode.nodeName === "TITLE") {
            titleDirty = true;
          } else {
            dirtyNodes.add(rec.target);
          }
        }
      } else if (rec.type === "attributes") {
        if (rec.target && rec.target.nodeType === 1) {
          dirtyNodes.add(rec.target);
        }
      } else if (rec.type === "childList") {
        if (rec.target && rec.target.nodeName === "TITLE") {
          titleDirty = true;
        }
        var added = rec.addedNodes;
        for (var j = 0; j < added.length; j++) {
          var node = added[j];
          if (node.nodeType === 1 || node.nodeType === 3) {
            dirtyNodes.add(node);
          }
        }
      }
    }

    if (dirtyNodes.size > 0 || titleDirty) {
      scheduleFlush();
    }
  }

  function createGlobeSvg(doc) {
    var svgNS = "http://www.w3.org/2000/svg";
    var svg = doc.createElementNS(svgNS, "svg");
    svg.setAttribute("class", "ls-i18n-switcher__icon");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "2");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.setAttribute("aria-hidden", "true");

    var circle = doc.createElementNS(svgNS, "circle");
    circle.setAttribute("cx", "12");
    circle.setAttribute("cy", "12");
    circle.setAttribute("r", "10");

    var line = doc.createElementNS(svgNS, "line");
    line.setAttribute("x1", "2");
    line.setAttribute("y1", "12");
    line.setAttribute("x2", "22");
    line.setAttribute("y2", "12");

    var path = doc.createElementNS(svgNS, "path");
    path.setAttribute(
      "d",
      "M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z",
    );

    svg.appendChild(circle);
    svg.appendChild(line);
    svg.appendChild(path);
    return svg;
  }

  function updateSwitcherVisual() {
    if (!switcherEl) return;
    var labelEl = switcherEl.querySelector(".ls-i18n-switcher__label");
    if (currentLang === "zh-CN") {
      if (labelEl) labelEl.textContent = "中文";
      switcherEl.setAttribute("aria-label", "切换界面语言（当前：简体中文，点击切换为 English）");
      switcherEl.setAttribute("title", "切换为 English");
      switcherEl.setAttribute("aria-pressed", "true");
    } else {
      if (labelEl) labelEl.textContent = "EN";
      switcherEl.setAttribute("aria-label", "Switch UI language (current: English, click to switch to 简体中文)");
      switcherEl.setAttribute("title", "Switch to 简体中文");
      switcherEl.setAttribute("aria-pressed", "false");
    }
  }

  function createSwitcherElement() {
    var doc = globalScope.document;
    if (!doc || !doc.createElement) return null;

    var btn = doc.createElement("button");
    btn.id = "ls-i18n-switcher";
    btn.type = "button";
    btn.className = "ls-i18n-switcher";
    btn.setAttribute("data-i18n-ignore", "true");
    btn.setAttribute("translate", "no");

    if (typeof doc.createElementNS === "function") {
      btn.appendChild(createGlobeSvg(doc));
    }

    var label = doc.createElement("span");
    label.className = "ls-i18n-switcher__label";
    btn.appendChild(label);

    btn.addEventListener("click", function () {
      setLanguage(currentLang === "zh-CN" ? "en" : "zh-CN");
    });

    switcherEl = btn;
    updateSwitcherVisual();
    return btn;
  }

  function ensureSwitcherMounted() {
    var doc = globalScope.document;
    if (!doc || !doc.body) return;
    if (globalScope.LS_I18N_CONFIG && globalScope.LS_I18N_CONFIG.showSwitcher === false) {
      return;
    }

    if (!switcherEl) {
      createSwitcherElement();
    }
    if (!switcherEl) return;

    // Prefer docking neatly inside the menubar hotkeys group on main SPA pages
    var menubarHotkeys =
      doc.querySelector(".lsf-menu-header__hotkeys") || doc.querySelector(".ls-menu-header__hotkeys");

    if (menubarHotkeys) {
      if (switcherEl.parentElement !== menubarHotkeys) {
        switcherEl.classList.remove("ls-i18n-switcher--floating");
        switcherEl.classList.add("ls-i18n-switcher--docked");
        menubarHotkeys.appendChild(switcherEl);
      }
      return;
    }

    // Fallback: floating pill on document.body (login, signup, 404/500 pages, or before SPA mounts)
    if (switcherEl.parentElement !== doc.body) {
      switcherEl.classList.remove("ls-i18n-switcher--docked");
      switcherEl.classList.add("ls-i18n-switcher--floating");
      doc.body.appendChild(switcherEl);
    }
  }

  function applyDocumentLang() {
    var doc = globalScope.document;
    if (doc && doc.documentElement) {
      doc.documentElement.setAttribute("lang", currentLang);
    }
  }

  function refresh() {
    var doc = globalScope.document;
    if (!doc) return;

    isApplying = true;
    try {
      applyDocumentLang();
      if (doc.body) {
        walkAndTranslate(doc.body);
      }
      translateDocumentTitle();
      ensureSwitcherMounted();
      updateSwitcherVisual();
    } finally {
      isApplying = false;
    }
  }

  function setLanguage(lang) {
    var nextLang = normalizeLang(lang);
    if (!nextLang || SUPPORTED_LANGS.indexOf(nextLang) === -1) return currentLang;
    if (nextLang === currentLang) {
      refresh();
      return currentLang;
    }

    currentLang = nextLang;
    saveLang(currentLang);
    refresh();

    try {
      if (typeof globalScope.dispatchEvent === "function" && typeof globalScope.CustomEvent === "function") {
        globalScope.dispatchEvent(
          new globalScope.CustomEvent("ls-i18n-change", {
            detail: { lang: currentLang },
            bubbles: true,
          }),
        );
      }
    } catch (_err) {
      // Ignore event errors in non-browser harnesses
    }

    return currentLang;
  }

  function startObserver() {
    var doc = globalScope.document;
    if (!doc || !doc.documentElement || typeof globalScope.MutationObserver !== "function") {
      return;
    }
    if (observer) return;

    observer = new globalScope.MutationObserver(handleMutations);
    observer.observe(doc.documentElement, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: TRANSLATABLE_ATTRS,
    });
  }

  function stopObserver() {
    if (observer) {
      observer.disconnect();
      observer = null;
    }
  }

  function bootstrap() {
    currentLang = resolveInitialLang();
    applyDocumentLang();

    // Drain any dictionaries/patterns queued before runtime loaded
    var queue = globalScope.__LS_I18N_QUEUE__;
    if (Array.isArray(queue)) {
      for (var i = 0; i < queue.length; i++) {
        var entry = queue[i];
        if (!entry) continue;
        if (entry.type === "dict") {
          registerDictionary(entry.lang, entry.data);
        } else if (entry.type === "patterns") {
          registerPatterns(entry.lang, entry.data);
        }
      }
      globalScope.__LS_I18N_QUEUE__ = [];
    }

    var doc = globalScope.document;
    if (!doc) return;

    var onReady = function () {
      refresh();
      startObserver();
    };

    if (doc.readyState === "loading") {
      doc.addEventListener("DOMContentLoaded", onReady, { once: true });
    } else {
      onReady();
    }
  }

  var api = {
    __initialized: true,
    getLanguage: function () {
      return currentLang;
    },
    setLanguage: setLanguage,
    toggleLanguage: function () {
      return setLanguage(currentLang === "zh-CN" ? "en" : "zh-CN");
    },
    translate: translateText,
    registerDictionary: registerDictionary,
    registerPatterns: registerPatterns,
    refresh: refresh,
    startObserver: startObserver,
    stopObserver: stopObserver,
    isElementProtected: isElementProtected,
    getSupportedLanguages: function () {
      return SUPPORTED_LANGS.slice();
    },
    getDictionarySize: function (lang) {
      var target = normalizeLang(lang) || currentLang;
      return dictionaries[target] ? dictionaries[target].size : 0;
    },
  };

  globalScope.LabelStudioI18n = api;
  bootstrap();
})(typeof window !== "undefined" ? window : globalThis);
