# Family Recipe Book

Live at **https://recipes.bobbyjoecool.dev/**

Our family's recipes, collected in one place. A static site on GitHub Pages.

## What's on the site

- **The cookbook** (`index.html`): opens on a table of contents grouped by category, or switch to Cards. Search, filter by category, and filter by badge: **Sourdough**, **Active starter**, **Discard** and **High protein**. Click a recipe for the full version, or hit **Print** for a clean printout of just that recipe. Every recipe has its own share link (`recipes.bobbyjoecool.dev/#apple-crisp`), and badge filters are saved in the address too (`?tag=sourdough`).
- **Add a recipe** (`add.html`): family can send a recipe without a GitHub account, in three ways:

  | Tab | What they do |
  | --- | --- |
  | **Type it in** | Fill in a form (ingredients and steps one per line; numbering and bullets are cleaned up automatically) with a live preview |
  | **Link to a recipe** | Paste a URL plus notes |
  | **PDF or photo** | Pick a file, such as a photo of a recipe card, and add notes |

  There are also **Copy** and **Download file** buttons. The form saves a draft on the sender's device, so a half-typed recipe survives closing the tab. Links and files that haven't been typed up yet are listed under **Waiting to be typed up**.

## How it fits together

```
recipes/*.json  ──►  scripts/build.py  ──►  data/recipes.json  ──►  index.html + app.js
 (one per recipe)     validates + bundles     (generated, not       (cards, search,
                      fails on any error       committed)            print)
```

Each recipe is its own JSON file in `recipes/`. GitHub Pages can't list a folder, so on every push a GitHub Action validates all of them, bundles them into one `data/recipes.json` that the page loads, and deploys the site. Pull requests are validated too but never deploy.

Submissions from the Add a recipe page go to a small Cloudflare Worker (`worker/`). It checks a family passcode and emails the submission, with a ready-to-save JSON file attached, so nothing goes live without review. GitHub Pages itself stores nothing.

## Recipe format

```json
{
  "$schema": "../recipe.schema.json",
  "id": "apple-crisp",
  "title": "Apple Crisp",
  "category": "Desserts",
  "contributor": "Grandma Lois",
  "preheatF": 350,
  "components": [
    {
      "name": null,
      "ingredients": ["6 apples, peeled and sliced", "1 cup oats", "1/2 cup brown sugar"],
      "directions": ["Spread apples in a 9x13 pan.", "Mix oats and sugar; sprinkle over apples.", "Bake at 350°F for 40 minutes."]
    }
  ],
  "notes": ["Serve warm with vanilla ice cream."],
  "tags": []
}
```

| Field | Required | Rules |
| --- | --- | --- |
| `id` | yes | Lowercase letters, numbers and dashes. Matches the file name (`apple-crisp` ↔ `apple-crisp.json`). Used in share links. |
| `title` | yes | Shown on the card. |
| `category` | yes | One of: `Appetizers`, `Breads & Rolls`, `Soups, Salads & Veggies`, `Entrees`, `Desserts`, `Canning`, `Miscellaneous`. |
| `contributor` | yes | Who it's from, or `null`. |
| `preheatF` | yes | Oven temperature as a whole number (`350`), or `null` for no-bake. Shown as a red badge. |
| `components` | yes | At least one part. Single-part recipes use one part with `"name": null`; multi-part recipes (cake + frosting) name every part. |
| `components[].ingredients` | yes | List of strings, one per ingredient. |
| `components[].directions` | yes | List of strings, one per step. Numbered automatically. |
| `notes` | yes | Tips, yield or storage info. `[]` for none. |
| `tags` | no | Badges: `"sourdough"`, `"active-starter"` (rises on fed starter), `"discard"` (uses unfed discard), `"high-protein"`. |

Two recipes with the same title (two family versions of Banana Pie) have different ids: `banana-pie` and `banana-pie-schwerin`.

## What the build checks

`scripts/build.py` fails the build, and nothing deploys, if any recipe:

- isn't valid JSON (it reports the line and column),
- is missing a field or has an unknown one (catches typos like `"ingrediants"`),
- has an `id` that doesn't match its file name, or duplicates another recipe's id,
- uses a category that isn't in the list,
- has a `preheatF` that isn't a whole number from 150 to 550 (or `null`),
- has an empty part, or an unnamed part in a multi-part recipe,
- uses an unknown tag, or lists a tag twice,
- still contains `REPLACE` placeholder text.

It also checks every `inbox/*.json`: required fields, a valid link for link items, and that the attached file exists for file items.

## Files

```
recipes/              one JSON file per recipe
recipes/_template.json  starting point for a new recipe (ignored by the build)
inbox/                links and PDFs/photos waiting to be typed up (public)
recipe.schema.json    editor autocomplete/validation for recipe files
scripts/new_recipe.py create a new recipe file
scripts/build.py      validate + bundle (CI runs this too)
scripts/recipe_config.py  category list, tag list, and other settings
.github/workflows/deploy.yml  validate on every push/PR, deploy on main
index.html, app.js    the cookbook
add.html, add.js      the Add a recipe page
render.js             recipe rendering shared by both pages
config.js             where the Add a recipe page sends submissions
worker/               Cloudflare Worker that emails submissions (not part of the site)
styles.css            styles for both pages
```

Scripts need only Python 3. The Worker's tests need only Node 18+.
