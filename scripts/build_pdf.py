#!/usr/bin/env python3
"""Build a printable PDF of every recipe, by section, alphabetical within each.

Sourdough and High protein recipes get their own sections instead of their
category. Each recipe gets its own page; one too long for a page runs onto the next. Needs Google Chrome (to print).

  python3 scripts/build_pdf.py                 # writes Family-Recipe-Book.pdf
  python3 scripts/build_pdf.py --out book.pdf
"""
import argparse
import html
import re
import subprocess
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from build import load_all  # noqa: E402
from recipe_config import CATEGORIES, TAGS  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"

# Tag-based sections, placed right after the category they mostly come from.
TAG_SECTIONS = {"sourdough": ("Sourdough", "Breads & Rolls"), "high-protein": ("High Protein", "Entrees")}


def sections_for(recipes):
    order = []
    for cat in CATEGORIES:
        order.append(cat)
        order += [name for name, after in TAG_SECTIONS.values() if after == cat]
    buckets = {name: [] for name in order}
    for r in recipes:
        tags = r.get("tags") or []
        home = next((TAG_SECTIONS[t][0] for t in TAG_SECTIONS if t in tags), r["category"])
        buckets[home].append(r)
    key = lambda r: (re.sub(r"[^a-z0-9 ]", "", r["title"].casefold()).strip(), (r["contributor"] or "").casefold())
    return [(name, sorted(items, key=key)) for name, items in buckets.items() if items]


def slug(s):
    return re.sub(r"[^a-z0-9]+", "-", s.lower()).strip("-")


e = html.escape


def recipe_html(r, section):
    meta = []
    if r["contributor"]:
        meta.append(f"From {e(r['contributor'])}")
    if r["preheatF"]:
        meta.append(f'<span class="preheat">Preheat oven to {r["preheatF"]}°F</span>')
    # Category is implied by the section; say it when the section is a tag section.
    if section != r["category"]:
        meta.append(e(r["category"]))
    tags = [t for t in (r.get("tags") or []) if TAGS.get(t, t) != section and t not in ("sourdough", "high-protein")]
    badges = "".join(f'<span class="badge">{e(TAGS.get(t, t))}</span>' for t in tags)
    comps = []
    for c in r["components"]:
        ing = "".join(f"<li>{e(i)}</li>" for i in c["ingredients"])
        steps = "".join(f"<li>{e(d)}</li>" for d in c["directions"])
        comps.append(f"""
      <section class="component">
        {f'<h4 class="part">{e(c["name"])}</h4>' if c["name"] else ''}
        <div class="cols">
          <div>{f'<h5>Ingredients</h5><ul>{ing}</ul>' if ing else ''}</div>
          <div>{f'<h5>Directions</h5><ol>{steps}</ol>' if steps else ''}</div>
        </div>
      </section>""")
    notes = "".join(f"<p>{e(n)}</p>" for n in r["notes"])
    return f"""
    <article class="recipe" id="r-{e(r['id'])}">
      <h3>{e(r['title'])}</h3>
      {f'<p class="meta">{" · ".join(meta)}</p>' if meta else ''}
      {f'<p class="badges">{badges}</p>' if badges else ''}
      {''.join(comps)}
      {f'<aside class="notes"><h5>Notes</h5>{notes}</aside>' if notes else ''}
    </article>"""


# Letter page minus the @page margins, in CSS px (96/in): 11in - 2*0.65in.
PAGE_H_PX = round((11 - 2 * 0.65) * 96)

# Shrink any recipe taller than one page until it fits (zoom also narrows the
# text, so lines rewrap). Runs once the web fonts have loaded.
FIT_JS = f"""
document.fonts.ready.then(() => {{
  for (const r of document.querySelectorAll('.recipe')) {{
    let z = 1;
    while (r.getBoundingClientRect().height > {PAGE_H_PX} * 0.97 && z > 0.4) {{
      z -= 0.02;
      r.style.zoom = z;
    }}
  }}
}});"""


def book_html(sections):
    body = [recipe_html(r, name) for name, items in sections for r in items]
    return f"""<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Family Recipe Book</title>
<link href="https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,500;9..144,700&family=Source+Sans+3:wght@400;600&display=block" rel="stylesheet">
<style>
  @page {{ size: letter; margin: 0.65in 0.7in; }}
  :root {{ --ink: #2b2420; --soft: #6b5e55; --accent: #a4462b; --line: #e4d9c8; --badge: #efe4cf;
    --serif: 'Fraunces', Georgia, serif; --sans: 'Source Sans 3', 'Helvetica Neue', Arial, sans-serif; }}
  * {{ box-sizing: border-box; }}
  /* Width of the printable area, so the on-screen measuring in FIT_JS matches print. */
  body {{ margin: 0; width: 7.1in; color: var(--ink); font: 10.5pt/1.4 var(--sans); }}
  a {{ color: inherit; text-decoration: none; }}

  /* Exactly one recipe per page: each starts a page, and FIT_JS shrinks any that are too long. */
  .recipe {{ margin: 0; break-inside: avoid; }}
  .recipe + .recipe {{ break-before: page; }}
  .recipe h3 {{ font: 700 16pt/1.15 var(--serif); margin: 0 0 3pt; break-after: avoid; }}
  .meta {{ margin: 0 0 4pt; color: var(--soft); }}
  .preheat {{ color: var(--accent); font-weight: 600; }}
  .badges {{ margin: 0 0 4pt; }}
  .badge {{ display: inline-block; background: var(--badge); border-radius: 99px; padding: 0 7pt; font-size: 8.5pt; margin-right: 4pt; }}
  .component {{ margin-top: 6pt; }}
  .part {{ font: 600 11pt var(--serif); margin: 0 0 2pt; color: var(--accent); }}
  .cols {{ display: grid; grid-template-columns: minmax(0, 2fr) minmax(0, 3fr); gap: 0.3in; }}
  h5 {{ font: 600 8pt var(--sans); letter-spacing: .08em; text-transform: uppercase; color: var(--soft); margin: 0 0 2pt; }}
  ul, ol {{ margin: 0; padding-left: 14pt; }}
  li {{ margin: 0 0 1.5pt; }}
  .notes {{ margin-top: 6pt; padding: 5pt 8pt; background: #faf5ec; border-left: 3px solid var(--line); }}
  .notes p {{ margin: 0 0 2pt; }}
</style></head>
<body>
  {''.join(body)}
  <script>{FIT_JS}</script>
</body></html>"""


def print_pdf(html_text, out_pdf, workdir):
    src = workdir / "book.html"
    src.write_text(html_text, encoding="utf-8")
    subprocess.run([CHROME, "--headless", "--disable-gpu", "--no-pdf-header-footer",
                    "--virtual-time-budget=15000",
                    f"--print-to-pdf={out_pdf}", src.as_uri()],
                   check=True, capture_output=True)


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--out", default="Family-Recipe-Book.pdf")
    args = ap.parse_args()
    if not Path(CHROME).exists():
        sys.exit("Needs Google Chrome.")

    recipes, problems = load_all()[:2]
    if problems:
        sys.exit("Fix the recipe errors first: python3 scripts/build.py")
    sections = sections_for(recipes)
    out = (ROOT / args.out).resolve()
    with tempfile.TemporaryDirectory() as tmp:
        print_pdf(book_html(sections), out, Path(tmp))

    print(f"✓ {sum(len(i) for _, i in sections)} recipes in {len(sections)} sections → {out.name}")
    for name, items in sections:
        print(f"  {name}: {len(items)}")


if __name__ == "__main__":
    main()
