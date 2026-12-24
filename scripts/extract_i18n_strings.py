#!/usr/bin/env python3
"""Scan Label Studio UI sources and report English strings not yet in zh-CN dictionaries.

Intended for post-merge maintenance after pulling upstream changes:
    python scripts/extract_i18n_strings.py
    python scripts/extract_i18n_strings.py --json out.json
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from collections import defaultdict
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
LOCALES_DIR = REPO_ROOT / "label_studio" / "core" / "static" / "i18n" / "locales"

SKIP_FILE_RE = re.compile(
    r"(\.(test|spec|stories)\.[jt]sx?$|[\\/](__tests__|__mocks__|stories|fixtures)[\\/])"
)
JSX_TEXT_RE = re.compile(r">([^<>{}\n\r]+)<")
PROP_STR_RE = re.compile(
    r'\b(?:title|label|placeholder|tooltip|description|header|aria-label|caption|'
    r'emptyText|confirmText|cancelText|okText|help|subTitle|message|text|buttonText|'
    r'heading|subheading|emptyMessage|actionText)\s*[:=]\s*'
    r'(?:"([^"\\\n]{2,180})"|\'([^\'\\\n]{2,180})\')'
)
PY_UI_RE = re.compile(
    r"""['"](?:title|label|help|help_text|placeholder|text|description|verbose_name)['"]"""
    r"""\s*:\s*['"]([^'"\\\n]{2,200})['"]"""
)
HTML_TEXT_RE = re.compile(r">([^<>{}%\n\r]+)<")
YAML_TITLE_RE = re.compile(r"^title:\s*(.+)$", re.MULTILINE)
DICT_KEY_RE = re.compile(r'^\s*"((?:[^"\\]|\\.)+)"\s*:\s*"(?:[^"\\]|\\.)*"\s*,?\s*$', re.MULTILINE)


def normalize_key(text: str) -> str:
    return (
        " ".join(text.split())
        .replace("\u2018", "'")
        .replace("\u2019", "'")
        .replace("\u201c", '"')
        .replace("\u201d", '"')
        .strip()
    )


def is_likely_ui_string(s: str) -> bool:
    s = normalize_key(s)
    if not s or len(s) < 2 or len(s) > 220:
        return False
    if not re.search(r"[A-Za-z]", s):
        return False
    if s.startswith(("http://", "https://", "/", "./", "../", "#", "--", "@", "$", "{", "[")):
        return False
    if re.match(r"^[a-z0-9_.:/-]+$", s) and " " not in s:
        return False
    if re.search(r"[;{}()=<>\\]|=>|\$\{|&&|\|\|", s) and not re.search(r"\([A-Za-z0-9%+\- ]+\)", s):
        return False
    if s.count("_") >= 2 or s.count("/") >= 2:
        return False
    if re.match(r"^[A-Z0-9_]{3,}$", s) and " " not in s:
        return False
    if re.search(r"\b(React\.|Promise|HTMLElement|ForwardRef|VariantProps|ReadonlySet)\b", s):
        return False
    return True


def load_existing_keys() -> set[str]:
    keys: set[str] = set()
    for path in sorted(LOCALES_DIR.glob("zh-CN.*.js")):
        if "patterns" in path.name:
            continue
        content = path.read_text(encoding="utf-8")
        for m in DICT_KEY_RE.finditer(content):
            raw_key = json.loads(f'"{m.group(1)}"')
            keys.add(normalize_key(raw_key))
            keys.add(normalize_key(raw_key).lower())
    return keys


def scan_web(rel_dir: str) -> dict[str, set[str]]:
    base = REPO_ROOT / rel_dir
    found: dict[str, set[str]] = defaultdict(set)
    if not base.exists():
        return found
    for path in base.rglob("*"):
        if not path.is_file() or path.suffix not in {".js", ".jsx", ".ts", ".tsx"}:
            continue
        if SKIP_FILE_RE.search(str(path)):
            continue
        text = path.read_text(encoding="utf-8", errors="ignore")
        rel = str(path.relative_to(REPO_ROOT)).replace("\\", "/")
        for m in JSX_TEXT_RE.finditer(text):
            val = normalize_key(m.group(1))
            if is_likely_ui_string(val):
                found[val].add(rel)
        for m in PROP_STR_RE.finditer(text):
            val = normalize_key(m.group(1) or m.group(2))
            if is_likely_ui_string(val):
                found[val].add(rel)
    return found


def scan_templates() -> dict[str, set[str]]:
    found: dict[str, set[str]] = defaultdict(set)
    for path in (REPO_ROOT / "label_studio").rglob("*.html"):
        if "static" in path.parts or "drf-yasg" in path.parts or "i18n" in path.parts:
            continue
        text = path.read_text(encoding="utf-8", errors="ignore")
        text = re.sub(r"<(script|style)[^>]*>.*?</\1>", "", text, flags=re.S | re.I)
        rel = str(path.relative_to(REPO_ROOT)).replace("\\", "/")
        for m in HTML_TEXT_RE.finditer(text):
            val = normalize_key(m.group(1))
            if is_likely_ui_string(val):
                found[val].add(rel)
        for m in re.finditer(r'(?:placeholder|aria-label|title)="([^"]{2,150})"', text):
            val = normalize_key(m.group(1))
            if is_likely_ui_string(val):
                found[val].add(rel)
    return found


def scan_backend_ui() -> dict[str, set[str]]:
    found: dict[str, set[str]] = defaultdict(set)
    for subdir in ("data_manager", "io_storages", "data_export", "users"):
        base = REPO_ROOT / "label_studio" / subdir
        if not base.exists():
            continue
        for path in base.rglob("*.py"):
            if "migrations" in path.parts or "tests" in path.parts:
                continue
            text = path.read_text(encoding="utf-8", errors="ignore")
            rel = str(path.relative_to(REPO_ROOT)).replace("\\", "/")
            for m in PY_UI_RE.finditer(text):
                val = normalize_key(m.group(1))
                if is_likely_ui_string(val):
                    found[val].add(rel)
    tpl_root = REPO_ROOT / "label_studio" / "annotation_templates"
    if tpl_root.exists():
        for path in tpl_root.rglob("config.yml"):
            text = path.read_text(encoding="utf-8", errors="ignore")
            rel = str(path.relative_to(REPO_ROOT)).replace("\\", "/")
            for m in YAML_TITLE_RE.finditer(text):
                val = normalize_key(m.group(1).strip().strip('"').strip("'"))
                if is_likely_ui_string(val):
                    found[val].add(rel)
    return found


def main() -> int:
    parser = argparse.ArgumentParser(description="Audit untranslated English UI strings.")
    parser.add_argument("--json", type=Path, help="Optional path to write full JSON report.")
    parser.add_argument("--limit", type=int, default=40, help="Max missing strings to print per bucket.")
    args = parser.parse_args()

    existing = load_existing_keys()
    buckets = {
        "app_labelstudio": scan_web("web/apps/labelstudio/src"),
        "lib_datamanager": scan_web("web/libs/datamanager/src"),
        "lib_editor": scan_web("web/libs/editor/src"),
        "lib_app_common": scan_web("web/libs/app-common/src"),
        "lib_ui": scan_web("web/libs/ui/src"),
        "lib_core": scan_web("web/libs/core/src"),
        "django_templates": scan_templates(),
        "backend_ui": scan_backend_ui(),
    }

    report: dict[str, dict[str, list[str]]] = {}
    total_candidates = 0
    total_covered = 0

    for name, found in buckets.items():
        missing: dict[str, list[str]] = {}
        for text, files in sorted(found.items()):
            total_candidates += 1
            norm = normalize_key(text)
            if norm in existing or norm.lower() in existing or norm.rstrip(":") in existing:
                total_covered += 1
            else:
                missing[text] = sorted(files)
        report[name] = missing
        covered = len(found) - len(missing)
        print(f"[{name}] total={len(found)} covered={covered} missing={len(missing)}")
        for s in list(missing.keys())[: args.limit]:
            print(f"  - {s}")

    pct = (total_covered / total_candidates * 100.0) if total_candidates else 100.0
    print(f"\nOverall candidate coverage: {total_covered}/{total_candidates} ({pct:.1f}%)")

    if args.json:
        args.json.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
        print(f"Wrote JSON report to {args.json}")

    return 0


if __name__ == "__main__":
    sys.exit(main())
