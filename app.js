(() => {
  'use strict';

  let CATEGORY_ORDER = [];

  const els = {
    grid: document.getElementById('grid'),
    toc: document.getElementById('toc'),
    search: document.getElementById('search'),
    chips: document.getElementById('categories'),
    tagChips: document.getElementById('tags'),
    tagRow: document.getElementById('tag-row'),
    count: document.getElementById('count'),
    empty: document.getElementById('empty'),
    dialog: document.getElementById('recipe-dialog'),
    dialogBody: document.getElementById('dialog-body'),
    printRoot: document.getElementById('print-root'),
  };

  let recipes = [];
  let byId = new Map();
  let activeCategory = 'All';
  let TAG_ORDER = [];
  const activeTags = new Set(); // recipe must have every selected tag
  let openId = null;
  const VIEW_KEY = 'recipe-view';
  let view = (() => { try { return localStorage.getItem(VIEW_KEY) || 'toc'; } catch { return 'toc'; } })();

  const { esc, fullHTML: sharedFullHTML, loadCategories, loadTags, tagLabel, tagBadgesHTML } = window.RecipeRender;

  const ingredientCount = (r) => r.components.reduce((n, c) => n + c.ingredients.length, 0);

  // ---------- Rendering ----------

  function cardHTML(r) {
    const preheat = r.preheatF ? `<span class="badge badge-preheat" title="Preheat oven">${r.preheatF}°F</span>` : '';
    const parts = r.components.filter((c) => c.name).map((c) => esc(c.name));
    const partsLine = parts.length > 1 ? `<p class="card-parts">${parts.join(' · ')}</p>` : '';
    return `
      <article class="card" data-id="${esc(r.id)}">
        <div class="card-top">
          <span class="card-cat">${esc(r.category)}</span>
          ${preheat}
        </div>
        <h2 class="card-title"><a href="#${esc(r.id)}" data-action="open">${esc(r.title)}</a></h2>
        ${r.contributor ? `<p class="card-by">${esc(r.contributor)}</p>` : ''}
        ${partsLine}
        ${tagBadgesHTML(r.tags, 'card-tags')}
        <div class="card-foot">
          <span class="card-meta">${ingredientCount(r)} ingredients</span>
          <button type="button" class="btn btn-small" data-action="print" aria-label="Print ${esc(r.title)}">Print</button>
        </div>
      </article>`;
  }

  const fullHTML = (r, { forPrint = false } = {}) =>
    sharedFullHTML(r, { forPrint, titleId: forPrint ? '' : 'dialog-title' });

  function renderChips() {
    const counts = recipes.reduce((m, r) => m.set(r.category, (m.get(r.category) || 0) + 1), new Map());
    const cats = ['All', ...CATEGORY_ORDER.filter((c) => counts.has(c)),
      ...[...counts.keys()].filter((c) => !CATEGORY_ORDER.includes(c))];
    els.chips.innerHTML = cats.map((c) => `
      <button type="button" class="chip" data-cat="${esc(c)}" aria-pressed="${c === activeCategory}">
        ${esc(c)} <span class="chip-n">${c === 'All' ? recipes.length : counts.get(c)}</span>
      </button>`).join('');
  }

  function renderTagChips() {
    const counts = recipes.reduce((m, r) => { r.tags.forEach((t) => m.set(t, (m.get(t) || 0) + 1)); return m; }, new Map());
    const tags = TAG_ORDER.filter((t) => counts.has(t));
    els.tagRow.hidden = tags.length === 0;
    els.tagChips.innerHTML = tags.map((t) => `
      <button type="button" class="chip chip-tag" data-tag="${esc(t)}" aria-pressed="${activeTags.has(t)}">
        <span class="tag-dot" data-tag="${esc(t)}" aria-hidden="true"></span>${esc(tagLabel(t))} <span class="chip-n">${counts.get(t)}</span>
      </button>`).join('');
  }

  function matches(r, q) {
    if (activeCategory !== 'All' && r.category !== activeCategory) return false;
    for (const t of activeTags) if (!r.tags.includes(t)) return false;
    if (!q) return true;
    return r._haystack.includes(q);
  }

  function tocHTML(list) {
    const groups = new Map();
    list.forEach((r) => {
      if (!groups.has(r.category)) groups.set(r.category, []);
      groups.get(r.category).push(r);
    });
    return [...groups].map(([cat, items]) => `
      <section class="toc-section">
        <h2 class="toc-cat">${esc(cat)} <span class="toc-n">${items.length}</span></h2>
        <ul class="toc-list">
          ${items.map((r) => `
            <li>
              <a href="#${esc(r.id)}" data-action="open" data-id="${esc(r.id)}">
                <span class="toc-title">${esc(r.title)}</span>
                ${r.tags.length ? `<span class="toc-tags">${r.tags.map((t) => `<span class="badge badge-tag" data-tag="${esc(t)}" title="${esc(tagLabel(t))}">${esc(tagLabel(t))}</span>`).join('')}</span>` : ''}
                <span class="toc-leader" aria-hidden="true"></span>
                <span class="toc-by">${esc(r.contributor || '')}</span>
              </a>
            </li>`).join('')}
        </ul>
      </section>`).join('');
  }

  function renderGrid() {
    const q = els.search.value.trim().toLowerCase();
    const list = recipes.filter((r) => matches(r, q));
    els.grid.hidden = view !== 'cards';
    els.toc.hidden = view !== 'toc';
    if (view === 'cards') els.grid.innerHTML = list.map(cardHTML).join('');
    else els.toc.innerHTML = tocHTML(list);
    els.empty.hidden = list.length > 0;
    els.count.textContent = `${list.length} of ${recipes.length} recipes`;
    document.querySelectorAll('[data-view]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.view === view));
  }

  function setView(next) {
    view = next;
    try { localStorage.setItem(VIEW_KEY, view); } catch { /* ignore */ }
    renderGrid();
  }

  // Tag filters live in the query string (?tag=sourdough) so a filtered list can be shared.
  function readFilterHash() {
    const params = new URLSearchParams(location.search);
    params.getAll('tag').flatMap((v) => v.split(',')).forEach((t) => { if (TAG_ORDER.includes(t)) activeTags.add(t); });
  }

  function writeFilterHash() {
    const params = new URLSearchParams(location.search);
    params.delete('tag');
    if (activeTags.size) params.set('tag', [...activeTags].join(','));
    const qs = params.toString();
    history.replaceState(null, '', location.pathname + (qs ? `?${qs.replace(/%2C/g, ',')}` : '') + location.hash);
  }

  // ---------- Dialog ----------

  function openRecipe(id, { pushHash = true } = {}) {
    const r = byId.get(id);
    if (!r) return;
    openId = id;
    els.dialogBody.innerHTML = fullHTML(r);
    if (!els.dialog.open) els.dialog.showModal();
    els.dialog.scrollTop = 0;
    if (pushHash && location.hash !== `#${id}`) history.pushState(null, '', `#${id}`);
  }

  function closeRecipe() {
    if (els.dialog.open) els.dialog.close();
  }

  els.dialog.addEventListener('close', () => {
    openId = null;
    if (location.hash) history.pushState(null, '', location.pathname + location.search);
  });

  // Click on the backdrop closes the dialog
  els.dialog.addEventListener('click', (e) => {
    if (e.target === els.dialog) closeRecipe();
  });

  // ---------- Printing ----------

  // While printing, the page shows only #print-root, on screen as well as on paper.
  // The iPhone/iPad home-screen app fires `afterprint` (and returns from print())
  // before it draws the print preview, so tearing down there made it print the
  // popup over the list. Desktop browsers block in print() until the user is done,
  // so a late `afterprint` is trusted; otherwise the view stays until the next tap or key.
  let endPrinting = null;

  function printRecipe(id) {
    const r = byId.get(id);
    if (!r) return;
    if (endPrinting) endPrinting();
    els.printRoot.innerHTML = `<article class="recipe-full">${fullHTML(r, { forPrint: true })}</article>`;
    document.body.classList.add('printing');
    const prevTitle = document.title;
    document.title = `${r.title} – Family Recipe Book`; // becomes the default PDF filename
    const startedAt = Date.now();
    const cleanup = () => {
      document.body.classList.remove('printing');
      els.printRoot.innerHTML = '';
      document.title = prevTitle;
      window.removeEventListener('afterprint', onAfterPrint);
      document.removeEventListener('pointerdown', cleanup, true);
      document.removeEventListener('keydown', cleanup, true);
      endPrinting = null;
    };
    const onAfterPrint = () => { if (Date.now() - startedAt > 1000) cleanup(); };
    endPrinting = cleanup;
    window.addEventListener('afterprint', onAfterPrint);
    window.print();
    // Listen for the next interaction only after print() returns, so the tap that started it doesn't count.
    setTimeout(() => {
      if (endPrinting !== cleanup) return;
      document.addEventListener('pointerdown', cleanup, true);
      document.addEventListener('keydown', cleanup, true);
    }, 0);
  }

  // ---------- Events ----------

  document.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-action]');
    if (btn) {
      const action = btn.dataset.action;
      const card = btn.closest('.card');
      if (action === 'open' && btn.dataset.id) { e.preventDefault(); openRecipe(btn.dataset.id); return; }
      if (action === 'open' && card) { e.preventDefault(); openRecipe(card.dataset.id); return; }
      if (action === 'print' && card) { e.stopPropagation(); printRecipe(card.dataset.id); return; }
      if (action === 'print-open' && openId) { printRecipe(openId); return; }
      if (action === 'close') { closeRecipe(); return; }
    }
    // Clicking anywhere else on a card opens it
    const card = e.target.closest('.card');
    if (card && !e.target.closest('button')) openRecipe(card.dataset.id);

    const viewBtn = e.target.closest('[data-view]');
    if (viewBtn) { setView(viewBtn.dataset.view); return; }

    const tagChip = e.target.closest('.chip[data-tag]');
    if (tagChip) {
      const t = tagChip.dataset.tag;
      if (activeTags.has(t)) activeTags.delete(t); else activeTags.add(t);
      tagChip.setAttribute('aria-pressed', activeTags.has(t));
      writeFilterHash();
      renderGrid();
      return;
    }

    const chip = e.target.closest('.chip[data-cat]');
    if (chip) {
      activeCategory = chip.dataset.cat;
      els.chips.querySelectorAll('.chip[data-cat]').forEach((c) => c.setAttribute('aria-pressed', c === chip));
      renderGrid();
    }
  });

  let t;
  els.search.addEventListener('input', () => { clearTimeout(t); t = setTimeout(renderGrid, 80); });

  window.addEventListener('popstate', () => {
    const id = decodeURIComponent(location.hash.slice(1));
    if (id && byId.has(id)) openRecipe(id, { pushHash: false });
    else closeRecipe();
  });

  // ---------- Load ----------

  fetch('data/recipes.json')
    .then((res) => {
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json();
    })
    .then(async (data) => {
      CATEGORY_ORDER = await loadCategories(data);
      TAG_ORDER = Object.keys(await loadTags());
      const catIndex = (c) => { const i = CATEGORY_ORDER.indexOf(c); return i === -1 ? 99 : i; };
      recipes = data
        .map((r) => ({
          ...r,
          components: r.components || [],
          notes: r.notes || [],
          tags: r.tags || [],
          _haystack: [
            r.title, r.contributor, r.category, ...(r.tags || []).map(tagLabel),
            ...(r.components || []).flatMap((c) => [c.name, ...c.ingredients]),
          ].join(' ').toLowerCase(),
        }))
        .sort((a, b) => catIndex(a.category) - catIndex(b.category) || a.title.localeCompare(b.title));
      byId = new Map(recipes.map((r) => [r.id, r]));
      readFilterHash();
      renderChips();
      renderTagChips();
      renderGrid();
      const id = decodeURIComponent(location.hash.slice(1));
      if (id && byId.has(id)) openRecipe(id, { pushHash: false });
    })
    .catch((err) => {
      els.count.textContent = '';
      els.toc.hidden = true;
      els.grid.hidden = false;
      const hint = location.protocol === 'file:'
        ? 'You opened this file directly. Run <code>python3 scripts/build.py</code> and then <code>python3 -m http.server</code> instead.'
        : 'The recipe data wasn\'t built for this deployment. In the repo, check that <strong>Settings → Pages → Source</strong> is set to <strong>GitHub Actions</strong>. Locally, run <code>python3 scripts/build.py</code> first.';
      els.grid.innerHTML = `<p class="empty">Couldn't load recipes (${esc(err.message)}). ${hint}</p>`;
    });
})();
