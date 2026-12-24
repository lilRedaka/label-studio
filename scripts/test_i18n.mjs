#!/usr/bin/env node
/**
 * Automated verification test suite for Label Studio's non-invasive i18n runtime & zh-CN locales.
 * Uses only Node.js built-in modules (no external npm dependencies required).
 *
 * Run:
 *   node scripts/test_i18n.mjs
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const I18N_DIR = path.join(REPO_ROOT, "label_studio", "core", "static", "i18n");
const LOCALES_DIR = path.join(I18N_DIR, "locales");

// --- Lightweight DOM + MutationObserver Harness for Node.js ---

class MockClassList {
  constructor(el) {
    this.el = el;
  }
  _set() {
    const raw = this.el.attributes.get("class") || "";
    return new Set(raw.split(/\s+/).filter(Boolean));
  }
  _save(set) {
    this.el.attributes.set("class", Array.from(set).join(" "));
  }
  add(...tokens) {
    const s = this._set();
    for (const t of tokens) s.add(t);
    this._save(s);
  }
  remove(...tokens) {
    const s = this._set();
    for (const t of tokens) s.delete(t);
    this._save(s);
  }
  contains(token) {
    return this._set().has(token);
  }
}

class MockNode {
  constructor(nodeType, doc) {
    this.nodeType = nodeType;
    this.ownerDocument = doc;
    this.parentNode = null;
    this.childNodes = [];
  }
  get parentElement() {
    return this.parentNode && this.parentNode.nodeType === 1 ? this.parentNode : null;
  }
  get isConnected() {
    let cur = this;
    while (cur) {
      if (cur === this.ownerDocument.documentElement) return true;
      cur = cur.parentNode;
    }
    return false;
  }
  appendChild(child) {
    if (child.parentNode) {
      child.parentNode.removeChild(child);
    }
    child.parentNode = this;
    this.childNodes.push(child);
    this.ownerDocument._notify({
      type: "childList",
      target: this,
      addedNodes: [child],
      removedNodes: [],
    });
    return child;
  }
  removeChild(child) {
    const idx = this.childNodes.indexOf(child);
    if (idx !== -1) {
      this.childNodes.splice(idx, 1);
      child.parentNode = null;
    }
    return child;
  }
}

class MockText extends MockNode {
  constructor(value, doc) {
    super(3, doc);
    this._value = String(value);
  }
  get nodeValue() {
    return this._value;
  }
  set nodeValue(val) {
    const next = String(val);
    if (next === this._value) return;
    this._value = next;
    this.ownerDocument._notify({
      type: "characterData",
      target: this,
    });
  }
  get textContent() {
    return this._value;
  }
  set textContent(val) {
    this.nodeValue = val;
  }
}

function matchesSimpleSelector(el, selector) {
  const parts = selector.split(",").map((s) => s.trim()).filter(Boolean);
  for (const part of parts) {
    if (part.startsWith(".")) {
      if (el.classList.contains(part.slice(1))) return true;
    } else if (part.startsWith("#")) {
      if (el.id === part.slice(1)) return true;
    } else if (part.startsWith("[") && part.endsWith("]")) {
      const inner = part.slice(1, -1);
      const eqIdx = inner.indexOf("=");
      if (eqIdx === -1) {
        if (el.hasAttribute(inner)) return true;
      } else {
        const attrName = inner.slice(0, eqIdx).trim();
        const attrVal = inner.slice(eqIdx + 1).trim().replace(/^['"]|['"]$/g, "");
        if (el.getAttribute(attrName) === attrVal) return true;
      }
    } else if (el.tagName === part.toUpperCase()) {
      return true;
    }
  }
  return false;
}

class MockElement extends MockNode {
  constructor(tagName, doc) {
    super(1, doc);
    this.tagName = tagName.toUpperCase();
    this.nodeName = this.tagName;
    this.attributes = new Map();
    this.classList = new MockClassList(this);
    this._listeners = new Map();
  }
  get id() {
    return this.attributes.get("id") || "";
  }
  set id(v) {
    this.setAttribute("id", v);
  }
  get className() {
    return this.attributes.get("class") || "";
  }
  set className(v) {
    this.setAttribute("class", v);
  }
  get type() {
    return (this.attributes.get("type") || "").toLowerCase();
  }
  set type(v) {
    this.setAttribute("type", v);
  }
  get textContent() {
    return this.childNodes.map((c) => c.textContent).join("");
  }
  set textContent(val) {
    this.childNodes = [];
    if (val !== "") {
      this.appendChild(new MockText(val, this.ownerDocument));
    }
  }
  setAttribute(name, value) {
    const str = String(value);
    const prev = this.attributes.get(name);
    this.attributes.set(name, str);
    if (prev !== str) {
      this.ownerDocument._notify({
        type: "attributes",
        target: this,
        attributeName: name,
      });
    }
  }
  getAttribute(name) {
    return this.attributes.has(name) ? this.attributes.get(name) : null;
  }
  hasAttribute(name) {
    return this.attributes.has(name);
  }
  matches(selector) {
    return matchesSimpleSelector(this, selector);
  }
  closest(selector) {
    let cur = this;
    while (cur && cur.nodeType === 1) {
      if (cur.matches(selector)) return cur;
      cur = cur.parentNode;
    }
    return null;
  }
  querySelector(selector) {
    for (const child of this.childNodes) {
      if (child.nodeType === 1) {
        if (child.matches(selector)) return child;
        const found = child.querySelector(selector);
        if (found) return found;
      }
    }
    return null;
  }
  addEventListener(type, fn) {
    if (!this._listeners.has(type)) this._listeners.set(type, []);
    this._listeners.get(type).push(fn);
  }
  click() {
    const fns = this._listeners.get("click") || [];
    for (const fn of fns) fn({ target: this });
  }
}

class MockDocument {
  constructor() {
    this.readyState = "complete";
    this._observers = new Set();
    this.documentElement = new MockElement("html", this);
    this.head = new MockElement("head", this);
    this.titleEl = new MockElement("title", this);
    this.titleEl.appendChild(new MockText("Projects | Label Studio", this));
    this.head.appendChild(this.titleEl);
    this.body = new MockElement("body", this);
    this.documentElement.appendChild(this.head);
    this.documentElement.appendChild(this.body);
  }
  get title() {
    return this.titleEl.textContent;
  }
  set title(v) {
    this.titleEl.textContent = v;
  }
  createElement(tag) {
    return new MockElement(tag, this);
  }
  createElementNS(_ns, tag) {
    return new MockElement(tag, this);
  }
  createTextNode(text) {
    return new MockText(text, this);
  }
  querySelector(selector) {
    return this.documentElement.querySelector(selector);
  }
  addEventListener() {}
  _notify(record) {
    for (const obs of this._observers) {
      obs._enqueue(record);
    }
  }
}

class MockMutationObserver {
  constructor(cb) {
    this._cb = cb;
    this._doc = null;
    this._filter = null;
  }
  observe(target, options) {
    this._doc = target.ownerDocument;
    this._filter = options.attributeFilter ? new Set(options.attributeFilter) : null;
    this._doc._observers.add(this);
  }
  disconnect() {
    if (this._doc) {
      this._doc._observers.delete(this);
    }
  }
  _enqueue(record) {
    if (record.type === "attributes" && this._filter && !this._filter.has(record.attributeName)) {
      return;
    }
    this._cb([record]);
  }
}

function createBrowserEnv({ search = "", savedLang = null } = {}) {
  const doc = new MockDocument();
  const storage = new Map();
  if (savedLang) storage.set("ls-i18n-lang", savedLang);
  const events = [];

  const env = {
    document: doc,
    location: { search },
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
    },
    MutationObserver: MockMutationObserver,
    URLSearchParams,
    CustomEvent: class CustomEvent {
      constructor(type, init = {}) {
        this.type = type;
        this.detail = init.detail;
      }
    },
    dispatchEvent: (ev) => events.push(ev),
    queueMicrotask,
    console,
    _events: events,
    _storage: storage,
  };
  env.window = env;
  env.globalThis = env;
  return env;
}

function loadI18nIntoEnv(env) {
  const ctx = vm.createContext(env);
  const loadOrder = [
    path.join(LOCALES_DIR, "zh-CN.common.js"),
    path.join(LOCALES_DIR, "zh-CN.project.js"),
    path.join(LOCALES_DIR, "zh-CN.datamanager.js"),
    path.join(LOCALES_DIR, "zh-CN.editor.js"),
    path.join(LOCALES_DIR, "zh-CN.patterns.js"),
    path.join(I18N_DIR, "i18n-runtime.js"),
  ];
  for (const filePath of loadOrder) {
    const code = fs.readFileSync(filePath, "utf8");
    vm.runInContext(code, ctx, { filename: filePath });
  }
  return ctx.LabelStudioI18n;
}

// --- Test Suite ---

let passed = 0;
async function test(name, fn) {
  await fn();
  passed += 1;
  console.log(`  PASS  ${name}`);
}

console.log("Running Label Studio i18n verification suite...\n");

await test("1. All locale JS files load cleanly with zero conflicting duplicate keys", () => {
  const files = fs
    .readdirSync(LOCALES_DIR)
    .filter((f) => f.startsWith("zh-CN.") && !f.includes("patterns"))
    .sort();
  assert.ok(files.length >= 4, "Expected at least 4 modular zh-CN dictionary files");

  const seen = new Map();
  const conflicts = [];
  for (const f of files) {
    const ctx = { __LS_I18N_QUEUE__: [] };
    vm.runInNewContext(fs.readFileSync(path.join(LOCALES_DIR, f), "utf8"), ctx);
    for (const item of ctx.__LS_I18N_QUEUE__) {
      for (const [k, v] of Object.entries(item.data)) {
        assert.equal(typeof v, "string");
        assert.ok(v.trim().length > 0, `Empty translation for key "${k}" in ${f}`);
        if (seen.has(k) && seen.get(k).v !== v) {
          conflicts.push({ key: k, first: seen.get(k), second: { file: f, v } });
        }
        seen.set(k, { file: f, v });
      }
    }
  }
  assert.deepEqual(conflicts, [], `Conflicting duplicate dictionary keys found: ${JSON.stringify(conflicts)}`);
  assert.ok(seen.size >= 600, `Expected comprehensive dictionary (>=600 entries), got ${seen.size}`);
  console.log(`        (${files.length} dictionary modules, ${seen.size} unique zh-CN entries)`);
});

await test("2. Exact lookup, whitespace preservation, curly quotes, ellipsis, and trailing colons", () => {
  const env = createBrowserEnv();
  const i18n = loadI18nIntoEnv(env);

  assert.equal(i18n.getLanguage(), "zh-CN");
  assert.equal(i18n.translate("Create Project"), "创建项目");
  assert.equal(i18n.translate("  Recent Projects  "), "  最近项目  ");
  assert.equal(i18n.translate("Annotator:"), "标注员：");
  assert.equal(i18n.translate("Uh oh, this page doesn’t exist."), "糟糕，该页面不存在。");
  assert.equal(i18n.translate("Search…"), "搜索…");
  assert.equal(i18n.translate("Search..."), "搜索...");
  // Already-Chinese and purely numeric text pass through untouched
  assert.equal(i18n.translate("已经是中文"), "已经是中文");
  assert.equal(i18n.translate("123 / 456 (50%)"), "123 / 456 (50%)");
});

await test("3. Dynamic interpolation patterns (counts, tasks, pagination, dates, DangerZone safety)", () => {
  const env = createBrowserEnv();
  const i18n = loadI18nIntoEnv(env);

  assert.equal(i18n.translate("Task #42"), "任务 #42");
  assert.equal(i18n.translate("5 of 10 Tasks (50%)"), "已完成 5 / 10 个任务 (50%)");
  assert.equal(i18n.translate("Large project detected (2,500 tasks)"), "检测到大型项目（共 2,500 个任务）");
  assert.equal(i18n.translate("3 files uploaded"), "已上传 3 个文件");
  assert.equal(i18n.translate("Delete 12 Annotations"), "删除 12 条标注");
  assert.equal(i18n.translate("Page 2 of 9"), "第 2 / 9 页");
  assert.equal(i18n.translate("Showing 1 - 30 of 120"), "显示第 1 - 30 条，共 120 条");
  assert.equal(i18n.translate("2 hours ago"), "2 小时前");
  assert.equal(i18n.translate("Deleted 5 tasks"), "已删除 5 个任务");
  // Critical: DangerZone confirmation keyword MUST remain literal English in quotes!
  assert.equal(
    i18n.translate('To proceed, type "delete" in the field below:'),
    '如需继续，请在下方输入框中输入 "delete"：',
  );
  assert.equal(
    i18n.translate('To proceed, type "cache" in the field below:'),
    '如需继续，请在下方输入框中输入 "cache"：',
  );
});

await test("4. DOM translation preserves React Text node identity & translates attributes and <option> safely", () => {
  const env = createBrowserEnv();
  const doc = env.document;

  const btn = doc.createElement("button");
  const textNode = doc.createTextNode("Create Project");
  btn.appendChild(textNode);
  btn.setAttribute("aria-label", "Create new project");
  btn.setAttribute("title", "Create Project");

  const input = doc.createElement("input");
  input.setAttribute("placeholder", "Dataset URL");
  input.setAttribute("value", "https://example.com/Projects");

  const select = doc.createElement("select");
  const opt = doc.createElement("option");
  opt.setAttribute("value", "Other");
  opt.appendChild(doc.createTextNode("Other"));
  select.appendChild(opt);

  doc.body.appendChild(btn);
  doc.body.appendChild(input);
  doc.body.appendChild(select);

  const i18n = loadI18nIntoEnv(env);

  // Same Text node object reference (in-place nodeValue mutation for React 18 safety)
  assert.strictEqual(btn.childNodes[0], textNode);
  assert.equal(textNode.nodeValue, "创建项目");
  assert.equal(btn.getAttribute("aria-label"), "创建新项目");
  assert.equal(btn.getAttribute("title"), "创建项目");
  assert.equal(input.getAttribute("placeholder"), "数据集 URL");
  // User input value MUST NOT be touched
  assert.equal(input.getAttribute("value"), "https://example.com/Projects");
  // <option> display text translated, while form submission value="Other" stays intact!
  assert.equal(opt.textContent, "其他");
  assert.equal(opt.getAttribute("value"), "Other");
  // Document lang & title updated
  assert.equal(doc.documentElement.getAttribute("lang"), "zh-CN");
  assert.equal(doc.title, "项目 | Label Studio");

  // Live switch back to English restores exact originals without reload
  i18n.setLanguage("en");
  assert.equal(textNode.nodeValue, "Create Project");
  assert.equal(btn.getAttribute("aria-label"), "Create new project");
  assert.equal(input.getAttribute("placeholder"), "Dataset URL");
  assert.equal(opt.textContent, "Other");
  assert.equal(doc.documentElement.getAttribute("lang"), "en");
  assert.equal(doc.title, "Projects | Label Studio");
});

await test("5. CRITICAL SAFETY: User annotation canvases (NER/RichText), CodeMirror, DataManager task rows, project titles are NEVER mutated", () => {
  const env = createBrowserEnv();
  const doc = env.document;

  // 1. NER / RichText annotation canvas (must NEVER change a single character or offsets break!)
  const annotationCanvas = doc.createElement("div");
  annotationCanvas.className = "lsf-main-view__annotation";
  const richText = doc.createElement("div");
  richText.className = "htx-richtext";
  const nerSpan = doc.createElement("span");
  nerSpan.appendChild(doc.createTextNode("Delete"));
  richText.appendChild(nerSpan);
  annotationCanvas.appendChild(richText);

  // 2. CodeMirror XML config editor
  const cm = doc.createElement("div");
  cm.className = "cm-editor";
  const cmLine = doc.createElement("div");
  cmLine.appendChild(doc.createTextNode("Settings"));
  cm.appendChild(cmLine);

  // 3. Data Manager task data row vs column header
  const dmHeader = doc.createElement("div");
  dmHeader.className = "lsf-table-head";
  dmHeader.appendChild(doc.createTextNode("Annotated by"));

  const dmRow = doc.createElement("div");
  dmRow.setAttribute("data-testid", "table-row");
  const dmCell = doc.createElement("span");
  dmCell.appendChild(doc.createTextNode("Create Project"));
  dmRow.appendChild(dmCell);

  // 4. User-authored Project card title & description
  const projTitle = doc.createElement("div");
  projTitle.className = "lsf-project-card__title-text";
  projTitle.appendChild(doc.createTextNode("Home"));

  // 5. Code / pre / kbd elements
  const kbd = doc.createElement("kbd");
  kbd.appendChild(doc.createTextNode("Enter"));
  const code = doc.createElement("code");
  code.appendChild(doc.createTextNode("Settings"));

  // 6. Explicit opt-out
  const ignored = doc.createElement("span");
  ignored.setAttribute("data-i18n-ignore", "true");
  ignored.appendChild(doc.createTextNode("Save"));

  doc.body.appendChild(annotationCanvas);
  doc.body.appendChild(cm);
  doc.body.appendChild(dmHeader);
  doc.body.appendChild(dmRow);
  doc.body.appendChild(projTitle);
  doc.body.appendChild(kbd);
  doc.body.appendChild(code);
  doc.body.appendChild(ignored);

  loadI18nIntoEnv(env);

  // Protected containers MUST stay 100% original English
  assert.equal(nerSpan.textContent, "Delete", "NER RichText canvas must NEVER be translated");
  assert.equal(cmLine.textContent, "Settings", "CodeMirror editor must NEVER be translated");
  assert.equal(dmCell.textContent, "Create Project", "Data Manager task data row must NEVER be translated");
  assert.equal(projTitle.textContent, "Home", "User project title must NEVER be translated");
  assert.equal(kbd.textContent, "Enter", "Keyboard shortcut <kbd> must NEVER be translated");
  assert.equal(code.textContent, "Settings", "<code> content must NEVER be translated");
  assert.equal(ignored.textContent, "Save", "[data-i18n-ignore] must NEVER be translated");

  // Meanwhile Data Manager column header IS translated
  assert.equal(dmHeader.textContent, "标注员");
});

await test("6. Live MutationObserver translates newly mounted SPA modals and dynamic React text updates", async () => {
  const env = createBrowserEnv();
  const doc = env.document;
  loadI18nIntoEnv(env);

  // Simulate React mounting a modal after load
  const modal = doc.createElement("div");
  const heading = doc.createElement("h2");
  const headingText = doc.createTextNode("Export data");
  heading.appendChild(headingText);
  modal.appendChild(heading);
  doc.body.appendChild(modal);

  // Flush microtask queue
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(headingText.nodeValue, "导出数据");

  // Simulate React updating the same Text node in place
  headingText.nodeValue = "Delete Project";
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(headingText.nodeValue, "删除项目");
});

await test("7. Switcher button docks into menubar when present, falls back to floating pill on auth pages, and toggles cleanly", async () => {
  // Standalone auth page (no menubar) -> floating pill on body
  const authEnv = createBrowserEnv();
  loadI18nIntoEnv(authEnv);
  const authSwitcher = authEnv.document.querySelector("#ls-i18n-switcher");
  assert.ok(authSwitcher, "Switcher button should be mounted on standalone page");
  assert.ok(authSwitcher.classList.contains("ls-i18n-switcher--floating"));
  assert.equal(authSwitcher.getAttribute("data-i18n-ignore"), "true");

  // Clicking toggles zh-CN -> en -> zh-CN and persists to localStorage
  authSwitcher.click();
  assert.equal(authEnv.LabelStudioI18n.getLanguage(), "en");
  assert.equal(authEnv._storage.get("ls-i18n-lang"), "en");
  authSwitcher.click();
  assert.equal(authEnv.LabelStudioI18n.getLanguage(), "zh-CN");
  assert.equal(authEnv._storage.get("ls-i18n-lang"), "zh-CN");

  // Main SPA page (menubar mounts dynamically) -> docks into .lsf-menu-header__hotkeys
  const spaEnv = createBrowserEnv();
  loadI18nIntoEnv(spaEnv);
  const hotkeysBar = spaEnv.document.createElement("div");
  hotkeysBar.className = "lsf-menu-header__hotkeys";
  spaEnv.document.body.appendChild(hotkeysBar);
  await Promise.resolve();
  await Promise.resolve();

  const spaSwitcher = spaEnv.document.querySelector("#ls-i18n-switcher");
  assert.strictEqual(spaSwitcher.parentElement, hotkeysBar);
  assert.ok(spaSwitcher.classList.contains("ls-i18n-switcher--docked"));
});

await test("8. URL query ?lang=en overrides default language and saves preference", () => {
  const env = createBrowserEnv({ search: "?lang=en" });
  const btn = env.document.createElement("button");
  btn.appendChild(env.document.createTextNode("Create Project"));
  env.document.body.appendChild(btn);

  const i18n = loadI18nIntoEnv(env);
  assert.equal(i18n.getLanguage(), "en");
  assert.equal(btn.textContent, "Create Project");
  assert.equal(env._storage.get("ls-i18n-lang"), "en");
});

await test("9. Django template integration is minimal (1-line include in base.html & simple.html) and CSP-nonce safe", () => {
  const baseHtml = fs.readFileSync(path.join(REPO_ROOT, "label_studio", "templates", "base.html"), "utf8");
  const simpleHtml = fs.readFileSync(path.join(REPO_ROOT, "label_studio", "templates", "simple.html"), "utf8");
  const injectHtml = fs.readFileSync(path.join(REPO_ROOT, "label_studio", "templates", "i18n", "inject.html"), "utf8");

  assert.ok(baseHtml.includes("{% include 'i18n/inject.html' %}"), "base.html must include i18n/inject.html");
  assert.ok(simpleHtml.includes("{% include 'i18n/inject.html' %}"), "simple.html must include i18n/inject.html");
  // Every <script> in inject.html must include request.csp_nonce
  const scriptTags = injectHtml.match(/<script\b[^>]*>/g) || [];
  assert.ok(scriptTags.length >= 6, "Expected locale + runtime script tags in inject.html");
  for (const tag of scriptTags) {
    assert.ok(tag.includes("request.csp_nonce"), `Script tag missing CSP nonce: ${tag}`);
  }
  // Every referenced static asset in inject.html must exist on disk
  const staticRefs = [...injectHtml.matchAll(/\{%\s*static\s+'([^']+)'\s*%\}/g)].map((m) => m[1]);
  assert.ok(staticRefs.length >= 7);
  for (const rel of staticRefs) {
    const full = path.join(REPO_ROOT, "label_studio", "core", "static", rel);
    assert.ok(fs.existsSync(full), `Missing static asset referenced in inject.html: ${rel}`);
  }
});

console.log(`\nAll ${passed} tests passed!`);
