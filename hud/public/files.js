// Files tab: tab switching + a simple list / editor over /api/files and /api/file.
(() => {
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const state = { folder: localStorage.getItem('ab.files.folder') || 'People', files: [], open: null, dirty: false };

  // ---- tabs ----
  function showView(view) {
    document.querySelectorAll('.tab').forEach((t) => {
      const on = t.dataset.view === view;
      t.classList.toggle('active', on);
      t.setAttribute('aria-selected', String(on));
    });
    $('view-projects').hidden = view !== 'projects';
    $('view-files').hidden = view !== 'files';
    localStorage.setItem('ab.view', view);
    if (view === 'files') loadList();
  }
  document.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => {
    if (state.dirty && !confirm('Discard unsaved changes?')) return;
    if (t.dataset.view !== 'files') state.dirty = false;
    showView(t.dataset.view);
  }));

  // ---- list ----
  const ago = (ms) => {
    const d = Math.floor((Date.now() - ms) / 86400000);
    return d <= 0 ? 'today' : d === 1 ? 'yesterday' : `${d}d ago`;
  };
  async function loadList() {
    const r = await fetch(`/api/files?folder=${encodeURIComponent(state.folder)}`);
    const data = await r.json();
    if (!r.ok) { $('files-items').innerHTML = `<li class="dim">${esc(data.error || 'error')}</li>`; return; }
    const sel = $('files-folder');
    sel.innerHTML = data.folders.map((f) => `<option${f === data.folder ? ' selected' : ''}>${esc(f)}</option>`).join('');
    state.files = data.files;
    renderList();
  }
  function renderList() {
    const q = $('files-search').value.trim().toLowerCase();
    const shown = state.files.filter((f) => !q || f.name.toLowerCase().includes(q) || f.search.includes(q));
    $('files-items').innerHTML = shown.length
      ? shown.map((f) => `<li><button type="button" class="file-item${state.open === f.name ? ' active' : ''}" data-name="${esc(f.name)}"><span>${esc(f.name)}</span><span class="dim">${ago(f.mtime)}</span></button></li>`).join('')
      : `<li class="dim">${q ? 'No matches.' : `No files in ${esc(state.folder)} yet. Add one above.`}</li>`;
  }
  $('files-search').addEventListener('input', renderList);
  $('files-folder').addEventListener('change', (e) => {
    if (state.dirty && !confirm('Discard unsaved changes?')) { e.target.value = state.folder; return; }
    state.folder = e.target.value;
    localStorage.setItem('ab.files.folder', state.folder);
    closeEditor();
    loadList();
  });
  $('files-items').addEventListener('click', (e) => {
    const b = e.target.closest('button.file-item');
    if (!b) return;
    if (state.dirty && !confirm('Discard unsaved changes?')) return;
    openFile(b.dataset.name);
  });

  // ---- editor ----
  function closeEditor() {
    state.open = null; state.dirty = false; state.mtime = null;
    $('file-title').textContent = 'Pick a file';
    $('file-body').value = ''; $('file-body').disabled = true;
    $('file-save').disabled = true; $('file-status').textContent = '';
  }
  function fillEditor(f) {
    state.open = f.name; state.mtime = f.mtime; state.dirty = false;
    $('file-title').textContent = f.name;
    $('file-body').value = f.body; $('file-body').disabled = false;
    $('file-save').disabled = false; $('file-status').textContent = '';
    renderList();
    document.body.classList.add('file-open');
  }
  async function openFile(name) {
    const r = await fetch(`/api/file?folder=${encodeURIComponent(state.folder)}&name=${encodeURIComponent(name)}`);
    const f = await r.json();
    if (!r.ok) { $('file-status').textContent = f.error || 'error'; return; }
    fillEditor(f);
  }
  $('file-body').addEventListener('input', () => { state.dirty = true; $('file-status').textContent = 'unsaved'; });

  async function save() {
    if (!state.open) return;
    $('file-save').disabled = true;
    const r = await fetch('/api/file', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ folder: state.folder, name: state.open, body: $('file-body').value, baseMtime: state.mtime }),
    });
    const f = await r.json();
    $('file-save').disabled = false;
    if (!r.ok) { $('file-status').textContent = f.error || 'error'; return; }
    state.mtime = f.mtime; state.dirty = false;
    $('file-status').textContent = 'saved';
    loadList();
  }
  $('file-save').addEventListener('click', save);
  $('file-body').addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); save(); }
  });

  $('files-new').addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = $('files-new-name');
    const name = input.value.trim();
    if (!name) { $('file-status').textContent = 'Enter a name first'; input.focus(); return; }
    if (state.dirty && !confirm('Discard unsaved changes?')) return;
    const r = await fetch('/api/file', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ folder: state.folder, name, create: true }),
    });
    const f = await r.json();
    if (!r.ok) { $('file-status').textContent = f.error || 'error'; return; }
    input.value = '';
    await loadList();
    fillEditor(f);
    $('file-body').focus();
  });

  $('file-back')?.addEventListener('click', () => document.body.classList.remove('file-open'));
  window.addEventListener('beforeunload', (e) => { if (state.dirty) { e.preventDefault(); e.returnValue = ''; } });

  showView(localStorage.getItem('ab.view') === 'files' ? 'files' : 'projects');
})();
