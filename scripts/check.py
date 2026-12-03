#!/usr/bin/env python3
"""Safety check for the Keramapke site.

Fails (exit code 1) as soon as the site would become anything more than
static pages with a little script of their own: server code, forms, files
loaded from other websites, inline scripts, scripts that talk to the network
or store anything, photos that still carry metadata (such as GPS location),
broken links, and so on. It also keeps the site findable: every page has a
title, a description and its canonical address, sitemap.xml lists them all,
and nothing tells search engines to stay away.

Netlify runs this as the build command (see netlify.toml), so a commit that
breaks a rule is never deployed. Run it yourself before pushing:

    python3 scripts/check.py

Standard library only: nothing to install, nothing to trust.
"""

from __future__ import annotations

import json
import os
import re
import sys
import xml.etree.ElementTree as ET
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import unquote, urlsplit

ROOT = Path(__file__).resolve().parent.parent
SITE = ROOT / "site"
SITE_URL = "https://www.keramapke.nl"  # the address search engines should list

# File types that may be published. Deliberately absent: anything that runs
# code other than our own .js (which must live in site/js/ and pass
# check_js), plus source maps, archives and documents.
ALLOWED_SUFFIXES = {
    ".html", ".css", ".js", ".txt", ".xml",
    ".svg", ".png", ".jpg", ".jpeg", ".webp", ".avif", ".gif", ".ico",
    ".woff2",
}

# Junk that operating systems drop into folders. Git ignores it, so it is
# never deployed; skip it when the check runs on a laptop.
IGNORED_NAMES = {".DS_Store", "Thumbs.db", "desktop.ini"}

# Elements that collect input, pull in other documents, or hold styles the
# Content-Security-Policy would block. <script> is checked on its own: only
# <script type="module" src="/js/..."> is allowed, and structured data for
# search engines, <script type="application/ld+json">, which is JSON that no
# browser runs.
FORBIDDEN_TAGS = {
    "form", "input", "textarea", "select",
    "iframe", "frame", "frameset", "object", "embed", "applet", "portal",
    "base", "style",
}

URL_ATTRIBUTES = {
    "href", "src", "srcset", "action", "formaction", "poster", "data",
    "background", "cite", "ping", "xlink:href",
}

# <link rel="..."> values that make the browser fetch something.
RESOURCE_RELS = {
    "stylesheet", "icon", "shortcut", "apple-touch-icon", "mask-icon",
    "manifest", "preload", "prefetch", "modulepreload", "preconnect",
    "dns-prefetch", "prerender",
}

# Netlify installs dependencies when it finds one of these files.
DEPENDENCY_FILES = [
    "package.json", "package-lock.json", "yarn.lock", "pnpm-lock.yaml",
    "bun.lockb", "deno.json", "requirements.txt", "Pipfile",
    "pyproject.toml", "Gemfile", "go.mod", "composer.json",
]

LARGE_IMAGE_BYTES = 600_000

# netlify.toml serves everything in this folder as image/avif.
AVIF_DIR = SITE / "images" / "avif"

CSS_URL = re.compile(r"""url\(\s*(?:"([^"]*)"|'([^']*)'|([^)\s]*))\s*\)""", re.IGNORECASE)
CSS_IMPORT = re.compile(r"""@import\s+(?:"([^"]*)"|'([^']*)')""", re.IGNORECASE)
CSS_LEGACY_CODE = re.compile(r"expression\s*\(|behavior\s*:|-moz-binding", re.IGNORECASE)
SVG_FORBIDDEN = re.compile(r"<\s*(script|foreignObject|iframe|embed|object|image)\b", re.IGNORECASE)
SVG_HANDLER = re.compile(r"\son[a-z]+\s*=", re.IGNORECASE)
SVG_HREF = re.compile(r"""href\s*=\s*["']\s*([^"']*)""", re.IGNORECASE)

# What the site's scripts may not do. They draw and react to clicks; they
# don't talk to servers, keep data, write HTML from strings or run strings
# as code.
JS_FORBIDDEN = [
    (re.compile(r"\beval\s*\(|\bFunction\s*\(|\bset(?:Timeout|Interval)\s*\(\s*[\"'`]"),
     "runs text as code"),
    (re.compile(r"\b(?:innerHTML|outerHTML|insertAdjacentHTML|srcdoc|createContextualFragment|DOMParser)\b"
                r"|\bdocument\s*\.\s*write"),
     "makes HTML from text (use textContent and createElement)"),
    (re.compile(r"\b(?:fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon|RTCPeerConnection|WebTransport)\b"),
     "talks to the network"),
    (re.compile(r"\b(?:localStorage|sessionStorage|indexedDB|caches)\b|\bdocument\s*\.\s*cookie"),
     "stores data in the visitor's browser"),
    (re.compile(r"\bimport\s*\(|\bimportScripts\b|\b(?:Shared)?Worker\b|\bserviceWorker\b"),
     "loads more code at run time"),
]
JS_IMPORT = re.compile(r"""\b(?:import|export)\b[^;'"`]*?\bfrom\s*(["'])(.*?)\1|\bimport\s*(["'])(.*?)\3""")
# A string or a comment; comments are blanked before JS_FORBIDDEN looks.
JS_TOKENS = re.compile(r"""("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`)|(//[^\n]*|/\*.*?\*/)""", re.DOTALL)


class Report:
    def __init__(self) -> None:
        self.errors: list[str] = []
        self.warnings: list[str] = []

    def error(self, where: str, message: str) -> None:
        self.errors.append(f"{where}: {message}")

    def warn(self, where: str, message: str) -> None:
        self.warnings.append(f"{where}: {message}")


class Page(HTMLParser):
    """Collects every start tag (with attributes and line), every id, the
    title, the lines of <script> elements that have code inside them, and the
    text of structured data (<script type="application/ld+json">)."""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.elements: list[tuple[str, dict[str, str], int]] = []
        self.ids: set[str] = set()
        self.title = ""
        self.inline_scripts: list[int] = []
        self.json_ld: list[tuple[int, str]] = []
        self._script: tuple[int, str] | None = None  # (line, type) of the open <script>
        self._script_text = ""
        self._in_title = False

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        attributes = {name.lower(): (value or "") for name, value in attrs}
        self.elements.append((tag.lower(), attributes, self.getpos()[0]))
        if attributes.get("id"):
            self.ids.add(attributes["id"])
        if tag.lower() == "script":
            self._script = (self.getpos()[0], attributes.get("type", "").strip().lower())
            self._script_text = ""
        elif tag.lower() == "title":
            self._in_title = True

    def handle_endtag(self, tag: str) -> None:
        if tag.lower() == "script" and self._script is not None:
            line, kind = self._script
            if kind == "application/ld+json":
                self.json_ld.append((line, self._script_text))
            elif self._script_text.strip():
                self.inline_scripts.append(line)
            self._script = None
        elif tag.lower() == "title":
            self._in_title = False

    def handle_data(self, data: str) -> None:
        if self._script is not None:
            self._script_text += data
        elif self._in_title:
            self.title += data

    def handle_startendtag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        self.handle_starttag(tag, attrs)


def rel(path: Path) -> str:
    return path.relative_to(ROOT).as_posix()


def clean_url(url: str) -> str:
    # Browsers ignore tabs and newlines anywhere in a URL ("java\nscript:").
    return re.sub(r"[\t\n\r]", "", url).strip()


def url_kind(url: str) -> str:
    """'local' (this site), 'external' (another site) or 'unsafe'."""
    url = clean_url(url)
    scheme = urlsplit(url).scheme.lower()
    if scheme in {"javascript", "data", "vbscript", "file", "blob", "filesystem"}:
        return "unsafe"
    if scheme or url.startswith("//"):
        return "external"
    return "local"


def resolve_local(url: str, base: Path) -> Path | None:
    """Map a local URL to a path inside site/, or None if it escapes it."""
    path = unquote(urlsplit(clean_url(url)).path)
    target = SITE / path.lstrip("/") if path.startswith("/") else base.parent / path
    target = Path(os.path.normpath(target))
    if target != SITE and SITE not in target.parents:
        return None
    return target


def served_file(target: Path, url_path: str) -> Path | None:
    """The file Netlify serves for a URL path, or None if there is none."""
    if url_path.endswith("/") or target == SITE:
        candidates = [target / "index.html"]
    else:
        candidates = [target, target / "index.html", target.with_name(target.name + ".html")]
    return next((c for c in candidates if c.is_file()), None)


def check_resource(url: str, base: Path, where: str, report: Report) -> None:
    """Anything the browser loads by itself must be a file on this site."""
    kind = url_kind(url)
    if kind == "unsafe":
        report.error(where, f"{url[:40]!r}: only files from the site itself may be loaded")
    elif kind == "external":
        report.error(
            where,
            f"{url!r} loads from another website; put the file in site/ instead "
            "(third-party requests share visitors' data, and the CSP blocks them anyway)",
        )
    elif not url.startswith("#"):
        target = resolve_local(url, base)
        if target is None or not target.is_file():
            report.error(where, f"{url!r} does not exist in site/")


def check_link(url: str, base: Path, pages: dict[Path, Page], where: str, report: Report) -> None:
    kind = url_kind(url)
    if kind == "unsafe":
        return  # reported with the other attributes
    parts = urlsplit(clean_url(url))
    if kind == "external":
        if parts.scheme.lower() not in {"https", "mailto", "tel"}:
            report.error(where, f"link to {url!r}: use https://")
        return
    if not parts.path:
        target_file: Path | None = base
    else:
        target = resolve_local(url, base)
        target_file = served_file(target, unquote(parts.path)) if target else None
        if target_file is None:
            report.error(where, f"broken link: {url!r}")
            return
    if parts.fragment and target_file in pages and parts.fragment not in pages[target_file].ids:
        report.error(where, f"link to {url!r}, but that page has no id={parts.fragment!r}")


def check_html(path: Path, page: Page, pages: dict[Path, Page], report: Report) -> None:
    for tag, attrs, line in page.elements:
        where = f"{rel(path)}:{line}"
        if tag in FORBIDDEN_TAGS:
            report.error(where, f"<{tag}> is not allowed (no forms, embeds or inline styles)")
        if tag == "script":
            check_script_tag(attrs, where, report)
        for name, value in attrs.items():
            if name.startswith("on"):
                report.error(where, f"{name}= is not allowed (no inline JavaScript: put it in site/js/)")
            elif name == "style":
                report.error(where, "style= is not allowed: put styling in css/style.css (the CSP blocks inline styles)")
            elif name in URL_ATTRIBUTES and url_kind(value) == "unsafe":
                report.error(where, f"{name}={value[:40]!r}: javascript:, data: and similar URLs are not allowed")
        if tag == "img" and "alt" not in attrs:
            report.error(where, '<img> needs alt text (alt="" if it is only decoration)')
        for name in ("src", "poster"):
            if name in attrs:
                check_resource(attrs[name], path, where, report)
        if "srcset" in attrs:
            for candidate in attrs["srcset"].split(","):
                url = candidate.strip().split(" ")[0]
                if url:
                    check_resource(url, path, where, report)
        if tag == "link":
            href = attrs.get("href", "")
            if set(attrs.get("rel", "").lower().split()) & RESOURCE_RELS:
                check_resource(href, path, where, report)
            elif url_kind(href) == "external" and urlsplit(clean_url(href)).scheme.lower() != "https":
                report.error(where, f"{href!r}: use https://")
        if tag == "a" and "href" in attrs:
            check_link(attrs["href"], path, pages, where, report)
    for line in page.inline_scripts:
        report.error(f"{rel(path)}:{line}", "no code inside <script>: put it in a file in site/js/")
    for line, text in page.json_ld:
        try:
            json.loads(text)
        except ValueError as e:
            report.error(f"{rel(path)}:{line}", f"structured data is not valid JSON: {e}")


def check_script_tag(attrs: dict[str, str], where: str, report: Report) -> None:
    if attrs.get("type", "").strip().lower() == "application/ld+json":
        if set(attrs) != {"type"}:
            report.error(where, '<script type="application/ld+json"> holds data only: no src or other attributes')
        return
    src = attrs.get("src", "")
    if attrs.get("type") != "module" or not src.startswith("/js/") or not src.endswith(".js"):
        report.error(where, 'only <script type="module" src="/js/....js"></script> is allowed')
    extra = set(attrs) - {"type", "src"}
    if extra:
        report.error(where, f"<script> may not have {', '.join(sorted(extra))}")


def check_css(path: Path, report: Report) -> None:
    text = path.read_text(encoding="utf-8")
    # Blank out comments but keep their newlines, so line numbers stay right.
    text = re.sub(r"/\*.*?\*/", lambda m: "\n" * m.group(0).count("\n"), text, flags=re.DOTALL)
    for match in list(CSS_URL.finditer(text)) + list(CSS_IMPORT.finditer(text)):
        url = next(group for group in match.groups() if group is not None)
        where = f"{rel(path)}:{text.count(chr(10), 0, match.start()) + 1}"
        check_resource(url, path, where, report)
    if CSS_LEGACY_CODE.search(text):
        report.error(rel(path), "contains expression(), behavior: or -moz-binding, which can run code")


def check_js(path: Path, report: Report) -> None:
    where = rel(path)
    if path.parent != SITE / "js":
        report.error(where, "scripts belong in site/js/")
    text = path.read_text(encoding="utf-8")
    # blank out comments (keeping line numbers), so the rules below look at
    # the code itself, strings included
    code = JS_TOKENS.sub(lambda m: m.group(1) or re.sub(r"[^\n]", " ", m.group(2)), text)
    for pattern, what in JS_FORBIDDEN:
        for match in pattern.finditer(code):
            line = code.count("\n", 0, match.start()) + 1
            report.error(f"{where}:{line}", f"{match.group(0).strip()!r} {what}; the site's scripts may not")
    for match in JS_IMPORT.finditer(code):
        spec = match.group(2) if match.group(2) is not None else match.group(4)
        line = code.count("\n", 0, match.start()) + 1
        target = resolve_local(spec, path) if spec.startswith(("./", "../")) else None
        if target is None or target.suffix != ".js" or not target.is_file():
            report.error(f"{where}:{line}", f"imports {spec!r}: only the site's own scripts (./name.js) may be imported")


def check_svg(path: Path, report: Report) -> None:
    text = path.read_text(encoding="utf-8")
    where = rel(path)
    if SVG_FORBIDDEN.search(text):
        report.error(where, "SVG contains a script, an embedded document or an image")
    if SVG_HANDLER.search(text):
        report.error(where, "SVG contains event handlers (on...=)")
    # finditer, not findall: findall reports groups that didn't match as "" instead of None
    urls = SVG_HREF.findall(text) + [
        next(g for g in m.groups() if g is not None) for m in CSS_URL.finditer(text)
    ]
    for url in urls:
        if not url.startswith("#"):
            report.error(where, f"SVG refers to {url!r}; only references inside the SVG (#...) are allowed")


def has_metadata(path: Path) -> bool:
    """True if a photo still carries EXIF or XMP (camera, date, GPS location)."""
    data = path.read_bytes()
    suffix = path.suffix.lower()
    if suffix in (".jpg", ".jpeg"):
        i = 2
        while i + 4 <= len(data) and data[i] == 0xFF:
            marker = data[i + 1]
            if marker == 0xDA:  # start of image data: no metadata after this
                return False
            length = int.from_bytes(data[i + 2:i + 4], "big")
            body = data[i + 4:i + 2 + length]
            if marker == 0xE1 and (body.startswith(b"Exif\x00") or body.startswith(b"http://ns.adobe.com/")):
                return True
            i += 2 + length
        return False
    if suffix == ".png":
        i = 8
        while i + 8 <= len(data):
            length = int.from_bytes(data[i:i + 4], "big")
            kind = data[i + 4:i + 8]
            if kind == b"eXIf" or (kind == b"iTXt" and data[i + 8:i + 8 + length].startswith(b"XML:com.adobe.xmp")):
                return True
            i += 12 + length
        return False
    if suffix == ".webp":
        i = 12
        while i + 8 <= len(data):
            kind = data[i:i + 4]
            length = int.from_bytes(data[i + 4:i + 8], "little")
            if kind in (b"EXIF", b"XMP "):
                return True
            i += 8 + length + (length & 1)
        return False
    if suffix == ".avif":
        head = data[:65536]
        return b"Exif" in head or b"application/rdf+xml" in head
    return False


def check_image(path: Path, report: Report) -> None:
    if has_metadata(path):
        report.error(
            rel(path),
            "photo still has EXIF/XMP metadata, which can include where it was taken. "
            "Strip it first (ImageOptim, squoosh.app, or: exiftool -all= photo.jpg)",
        )
    size = path.stat().st_size
    if size > LARGE_IMAGE_BYTES:
        report.warn(rel(path), f"{size // 1000} KB is heavy for a web page; ~2000 px wide and under 500 KB is plenty")


def check_netlify_toml(report: Report) -> None:
    path = ROOT / "netlify.toml"
    where = "netlify.toml"
    if not path.is_file():
        report.error(where, "missing")
        return
    text = path.read_text(encoding="utf-8")
    try:
        import tomllib
    except ModuleNotFoundError:  # Python < 3.11: check the text roughly
        if not re.search(r'^\s*publish\s*=\s*"site/?"', text, re.MULTILINE):
            report.error(where, 'publish must be "site"')
        for table in ("functions", "edge_functions", "plugins", "context"):
            if re.search(r"^\s*\[\[?\s*%s\b" % table, text, re.MULTILINE):
                report.error(where, f"[{table}] is not allowed")
        if "default-src 'none'" not in text:
            report.error(where, "the Content-Security-Policy must start from default-src 'none'")
        for loose in ("'unsafe-inline'", "'unsafe-eval'"):
            if loose in text:
                report.error(where, f"the Content-Security-Policy must not allow {loose}")
        report.warn(where, "Python < 3.11, so netlify.toml was only checked roughly")
        return

    config = tomllib.loads(text)
    if config.get("build", {}).get("publish", "").strip("/") != "site":
        report.error(where, 'publish must be "site": only that folder may be public')
    for key, what in (
        ("functions", "no Netlify Functions"),
        ("edge_functions", "no Edge Functions"),
        ("plugins", "no build plugins"),
        ("context", "the same settings for every deploy"),
    ):
        if key in config:
            report.error(where, f"[{key}] is not allowed: {what}")
    for rule in config.get("redirects", []):
        to = str(rule.get("to", ""))
        if re.match(r"(?i)(https?:)?//", to) and int(rule.get("status", 301)) == 200:
            report.error(where, f"redirect to {to} with status 200 would make Netlify a proxy for another site")

    values = next((r.get("values", {}) for r in config.get("headers", []) if r.get("for") == "/*"), None)
    if values is None:
        report.error(where, 'needs a [[headers]] rule for "/*" with the security headers')
        return
    csp = values.get("Content-Security-Policy", "")
    tokens = csp.replace(";", " ").split()
    if "default-src 'none'" not in csp:
        report.error(where, "the Content-Security-Policy must start from default-src 'none'")
    if "frame-ancestors 'none'" not in csp:
        report.error(where, "the Content-Security-Policy must include frame-ancestors 'none'")
    for loose in ("'unsafe-inline'", "'unsafe-eval'", "'unsafe-hashes'", "'wasm-unsafe-eval'", "'strict-dynamic'",
                  "*", "http:", "https:", "data:", "blob:"):
        if loose in tokens:
            report.error(where, f"the Content-Security-Policy must not allow {loose}")
    directives = {d.split()[0]: d.split()[1:] for d in csp.split(";") if d.split()}
    for name in ("script-src", "script-src-elem", "script-src-attr", "worker-src", "connect-src"):
        if name in directives and set(directives[name]) - {"'self'", "'none'"}:
            report.error(where, f"{name} may only allow 'self' (the site's own files)")
    if values.get("X-Content-Type-Options") != "nosniff":
        report.error(where, "X-Content-Type-Options must be nosniff")
    if "max-age" not in values.get("Strict-Transport-Security", ""):
        report.error(where, "Strict-Transport-Security (HSTS) is missing")
    for rule in config.get("headers", []):
        robots = str(rule.get("values", {}).get("X-Robots-Tag", "")).lower()
        if "noindex" in robots or "none" in robots.split():
            report.error(where, f"X-Robots-Tag on {rule.get('for')!r} keeps the site out of Google; the site is launched")


def page_url(path: Path) -> str:
    """The address a page is published at: site/work/index.html -> .../work/"""
    name = path.relative_to(SITE).as_posix()
    if name == "index.html" or name.endswith("/index.html"):
        name = name[: -len("index.html")]
    return f"{SITE_URL}/{name}"


def local_file(url: str) -> Path | None:
    """The file in site/ behind one of this site's absolute URLs, if any."""
    if not url.startswith(SITE_URL + "/"):
        return None
    target = resolve_local(url[len(SITE_URL):], SITE / "index.html")
    return served_file(target, urlsplit(url).path) if target else None


def check_seo(pages: dict[Path, Page], report: Report) -> None:
    """Every page can be found: a title, a description, its canonical address
    (the same in og:url), share pictures that exist, and a place in
    sitemap.xml. Only the not-found page stays out of search results."""
    listed: set[str] = set()
    for path, page in pages.items():
        where = rel(path)
        metas = {(a.get("name") or a.get("property") or "").lower(): a.get("content", "")
                 for tag, a, _ in page.elements if tag == "meta"}
        if path == SITE / "404.html":
            if "noindex" not in metas.get("robots", "").lower():
                report.error(where, 'needs <meta name="robots" content="noindex">: it is not a page to find')
            continue
        url = page_url(path)
        listed.add(url)
        if "noindex" in metas.get("robots", "").lower():
            report.error(where, "has noindex, so search engines won't list it")
        if not page.title.strip():
            report.error(where, "needs a <title>")
        if not metas.get("description", "").strip():
            report.error(where, 'needs <meta name="description" content="...">: the text under the title in Google')
        canonical = [a.get("href", "") for tag, a, _ in page.elements
                     if tag == "link" and "canonical" in a.get("rel", "").lower().split()]
        if canonical != [url]:
            report.error(where, f'needs exactly one <link rel="canonical" href="{url}">')
        if metas.get("og:url") != url:
            report.error(where, f'needs <meta property="og:url" content="{url}">')
        image = metas.get("og:image", "")
        if not image or local_file(image) is None:
            report.error(where, f"og:image {image!r} is not a picture on this site ({SITE_URL}/...)")

    sitemap = SITE / "sitemap.xml"
    try:
        root = ET.parse(sitemap).getroot()
    except (OSError, ET.ParseError) as e:
        report.error("site/sitemap.xml", f"missing or not valid XML: {e}")
        return
    ns = "{http://www.sitemaps.org/schemas/sitemap/0.9}"
    locs = [(e.text or "").strip() for e in root.iter(ns + "loc")]
    for url in sorted(listed - set(locs)):
        report.error("site/sitemap.xml", f"does not list {url}")
    for url in sorted(set(locs) - listed):
        report.error("site/sitemap.xml", f"lists {url}, which is not a page of the site")
    for e in root.iter("{http://www.google.com/schemas/sitemap-image/1.1}loc"):
        if local_file((e.text or "").strip()) is None:
            report.error("site/sitemap.xml", f"lists the picture {e.text!r}, which is not on the site")
    robots = SITE / "robots.txt"
    text = robots.read_text(encoding="utf-8") if robots.is_file() else ""
    if f"Sitemap: {SITE_URL}/sitemap.xml" not in text:
        report.error("site/robots.txt", f"missing, or without the line Sitemap: {SITE_URL}/sitemap.xml")
    if re.search(r"(?im)^\s*disallow\s*:\s*/\s*$", text):
        report.error("site/robots.txt", "Disallow: / keeps search engines out of the whole site")


def check_repo(report: Report) -> None:
    if (ROOT / "netlify").exists():
        report.error("netlify/", "no Netlify Functions or Edge Functions: the site has no server code")
    for name in DEPENDENCY_FILES:
        if (ROOT / name).exists():
            report.error(name, "the site has no dependencies (Netlify would install them on every deploy)")
    for path in ROOT.rglob(".env*"):
        if ".git" not in path.relative_to(ROOT).parts:
            report.error(rel(path), "no secrets or environment files in this repository")
    for name in ("_redirects", "_headers"):
        if (SITE / name).exists():
            report.error(f"site/{name}", "keep all Netlify settings in netlify.toml, where this check reads them")
    for name in ("index.html", "404.html"):
        if not (SITE / name).is_file():
            report.error(f"site/{name}", "missing")


def main() -> int:
    report = Report()
    check_repo(report)
    check_netlify_toml(report)

    files = []
    for path in sorted(SITE.rglob("*")):
        if path.name in IGNORED_NAMES or (path.is_dir() and not path.is_symlink()):
            continue
        if path.parent == SITE and path.name in ("_redirects", "_headers"):
            continue  # already reported by check_repo
        if path.is_symlink():
            report.error(rel(path), "no symlinks in site/ (they can publish files from elsewhere)")
        elif any(part.startswith(".") for part in path.relative_to(SITE).parts):
            report.error(rel(path), "hidden files are not published")
        elif path.suffix.lower() not in ALLOWED_SUFFIXES:
            report.error(rel(path), f"{path.suffix or 'files without an extension'} may not be published")
        elif (path.parent == AVIF_DIR) != (path.suffix.lower() == ".avif"):
            report.error(rel(path), f"AVIF files, and only those, go in {rel(AVIF_DIR)}/: netlify.toml serves that folder as image/avif")
        else:
            files.append(path)

    pages: dict[Path, Page] = {}
    for path in files:
        if path.suffix.lower() == ".html":
            page = Page()
            page.feed(path.read_text(encoding="utf-8"))
            page.close()
            pages[path] = page
    for path in files:
        suffix = path.suffix.lower()
        if suffix == ".html":
            check_html(path, pages[path], pages, report)
        elif suffix == ".css":
            check_css(path, report)
        elif suffix == ".js":
            check_js(path, report)
        elif suffix == ".svg":
            check_svg(path, report)
        elif suffix in (".jpg", ".jpeg", ".png", ".webp", ".avif", ".gif"):
            check_image(path, report)
    check_seo(pages, report)

    for warning in report.warnings:
        print(f"warning: {warning}")
    if report.errors:
        print(f"\n{len(report.errors)} problem(s), so this must not be deployed:\n")
        for error in report.errors:
            print(f"  - {error}")
        return 1
    print(f"OK: {len(pages)} pages, {len(files)} files. Static and self-contained: nothing runs on a server.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
