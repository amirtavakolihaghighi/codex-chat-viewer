'use strict';
const $ = (s) => document.querySelector(s),
  $$ = (s) => [...document.querySelectorAll(s)];
const main = $('#main'),
  dlg = $('#dialog'),
  token = $('meta[name=viewer]').content,
  demo = $('meta[name=demo]').content === 'true';
const esc = (x) =>
  String(x ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
  );
const fmt = (x) => Number(x || 0).toLocaleString('en-US');
const compact = (n) =>
  new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(n || 0);
const bytes = (n) => (n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.ceil(n / 1024) + ' KB');
const day = (t) =>
  new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
const clock = (t) => new Date(t).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
const date = (t) => day(t) + ' · ' + clock(t);
const name = (p) =>
  String(p || '')
    .split(/[\\/]/)
    .filter(Boolean)
    .at(-1) ||
  p ||
  'No workspace';
const sum = (list, k) => list.reduce((a, x) => a + (Number(x[k]) || 0), 0);
const color = (i) =>
  ['#147f68', '#7062cb', '#367ac5', '#bf702e', '#b54f86', '#468c9b', '#85752a'][Math.max(i, 0) % 7];
const ib = (act, k, title, on = false) =>
  `<button class="ib ${on ? 'on' : ''}" data-a="${esc(act)}" title="${esc(title)}" aria-label="${esc(title)}">${icon(k)}</button>`;
const btn = (a, t, k = '', cls = '') =>
  `<button class="btn ${cls}" data-a="${esc(a)}">${k ? icon(k, 16) : ''}${esc(t)}</button>`;
const link = (a, t) => `<button class="link" data-a="${esc(a)}">${esc(t)} ${icon('right', 14)}</button>`;
const empty = (title, text, k = 'chat') =>
  `<div class="empty">${icon(k, 30)}<h2>${esc(title)}</h2>${esc(text)}</div>`;
const heading = (title, desc, actions = '', count = '') =>
  `<div class="spread heading"><div class="grow"><h1 class="flex break">${esc(title)} ${count !== '' ? '<span class="count">' + count + '</span>' : ''}</h1><p class="break">${esc(desc)}</p></div><div class="actions">${actions}</div></div>`;
const line = (left, right = '') =>
  `<div class="rowline spread"><div class="grow">${left}</div>${right}</div>`;
const input = (id, value = '', placeholder = '') =>
  `<input id="${id}" value="${esc(value)}" placeholder="${esc(placeholder)}" autocomplete="off">`;
const check = (id, t, v) =>
  `<label><input id="${id}" type="checkbox" ${v ? 'checked' : ''}>${esc(t)}</label>`;
const options = (arr, selected) =>
  arr
    .map(([k, t]) => `<option value="${esc(k)}" ${selected === k ? 'selected' : ''}>${esc(t)}</option>`)
    .join('');
const labels = {
  user: 'You',
  answer: 'Codex',
  note: 'Progress',
  agent: 'Agent',
  edit: 'File change',
  command: 'Command',
  tool: 'Tool',
  error: 'Error',
  event: 'Event',
};
let state,
  threads = [],
  projects = [],
  current,
  items = [],
  section = 'all',
  page = 'home',
  param = '',
  sub = '',
  previous = 'home',
  epoch = 0;
let filters = {},
  ascending = false,
  query = '',
  searchOptions = {},
  only = localStorage.only === 'true',
  chatTab = 'Chat',
  toastTimeout,
  searchTimer;
let mapIds = [],
  mapTarget = '',
  mapPlan = [],
  prefix = '',
  lastScroll = 0,
  expanded = false;
const titleOf = (x) => x.personal?.title || x.title;
const find = (id) => threads.find((x) => x.id === id);
const projectIndex = (p) => projects.findIndex((g) => g.cwd === p);
const go = (route) => {
  if (location.hash === '#' + route) routePage().catch(routeError);
  else location.hash = route;
};
const mainThreads = () => threads.filter((x) => !x.isAgent);
const group = (arr, key) => {
  const map = new Map();
  for (const x of arr) {
    const k = key(x);
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(x);
  }
  return [...map].sort((a, b) => b[1].length - a[1].length);
};
function ago(t) {
  const mins = Math.floor((Date.now() - t) / 60000);
  return mins < 1
    ? 'Just now'
    : mins < 60
      ? mins + 'm ago'
      : mins < 1440
        ? Math.floor(mins / 60) + 'h ago'
        : new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

function vaultPage() {
  const saved = threads.filter((x) => x.saved).length;
  const bg = state.background;
  const background = !bg?.available
    ? ''
    : `<div class="notice stack">
    <div class="spread wrap"><h3>Prompt & answer backups</h3>
    <span class="pill ${bg.running && !bg.errors?.length ? 'green' : ''}">${!bg.enabled ? 'Off' : !bg.running ? 'Stopped' : bg.errors?.length ? 'Check log' : 'Running'}</span></div>
    <p>Save new prompts and final answers as Codex writes them. A local helper starts at Windows sign-in and works with the viewer closed.</p>
    ${bg.checked ? '<small>Last check: ' + date(bg.checked) + '</small>' : ''}
    ${bg.errors?.length ? '<div class="warn break">' + esc(bg.errors[0]) + '</div>' : ''}
    <div class="actions">${!bg.running ? btn('enablebg', bg.enabled ? 'Restart helper' : 'Enable background backup', 'shield', 'primary') : ''}${bg.enabled ? btn('disablebg', 'Turn off background backup') : ''}</div>
    </div>`;
  main.innerHTML = `<div class="page stack">${heading('Backup vault', 'Independent, versioned copies of your local transcripts.', btn('allzip', 'Export all', 'download') + btn('import', 'Import ZIP', 'upload') + btn('backup', 'Back up now', 'shield', 'primary'))}
 <div class="card pad stack"><div class="spread wrap"><h2>${saved} of ${threads.length} chats saved</h2>${btn('verify', 'Verify copies', 'check')}</div>
 <div class="meter"><div style="width:${(100 * saved) / (threads.length || 1)}%"></div></div>
 <div class="spread"><small class="break">${esc(state.vault)}</small>${btn('vaultdir', 'Change folder')}</div>
 ${background}
 ${check('auto', 'Additional one-minute backups while the viewer server is running', state.auto)}
 <p class="small">Snapshots include original transcript segments, not external attachments, credentials files or your project files. Chat content can contain secrets. Choose a private location.</p><input hidden type="file" id="zip" accept=".zip"></div>
 <h2>Saved versions</h2><div class="card">${state.versions.map((v) => line(`<a href="#chat/${v.key}" class="break">${esc(v.title)}</a><div class="small">${date(v.saved)} · ${bytes(v.bytes)} ${v.imported ? '· Imported' : ''}</div>`, btn('zip:' + v.key, 'ZIP', 'download'))).join('') || empty('No snapshots yet', 'Back up now to save an independent copy.', 'vault')}</div>
 <h2>Backup log</h2><div class="card">${
   state.log
     .slice(0, 20)
     .map((l) =>
       line(
         `${date(l.stamp)} · ${l.reason ? 'Background: ' + esc(l.reason) + ' · ' : ''}${l.added} new versions<div class="warn">${esc(l.errors.join(' · '))}</div>`
       )
     )
     .join('') || line('No backups yet.')
 }</div></div>`;
}
function memoryPage() {
  const groups = group(state.notes, (x) => x.file);
  main.innerHTML = `<div class="page">${heading('Memories & instructions', 'Local Markdown notes and global AGENTS.md. Versions are captured when the library refreshes.')}
 <div class="card">${groups.map(([file, list]) => line(`<strong class="break">${esc(file)}</strong><div class="small">${list.length} versions · ${date(list[0].stamp)}</div>`, btn('memory:' + state.notes.indexOf(list[0]), 'Read'))).join('') || empty('No memory files found', 'Generated memories may be disabled or not available on this profile.', 'book')}</div></div>`;
}
async function showMemory(index, compare = false) {
  const note = state.notes[index],
    list = state.notes.filter((x) => x.file === note.file);
  const data = await api('memory', note);
  const older = list[list.indexOf(note) + 1];
  let body = data.html;
  if (compare && older) {
    const old = (await api('memory', older)).text.split('\n'),
      now = data.text.split('\n');
    const a = new Set(old),
      b = new Set(now);
    body =
      '<small>Lines unique to each version (ignores moves and duplicates)</small><pre class="diff">' +
      old
        .filter((x) => !b.has(x))
        .map((x) => '<span class="minus">- ' + esc(x) + '</span>')
        .join('\n') +
      '\n' +
      now
        .filter((x) => !a.has(x))
        .map((x) => '<span class="plus">+ ' + esc(x) + '</span>')
        .join('\n') +
      '</pre>';
  }
  modal(
    note.file,
    `<div class="actions"><select id="versions">${options(
      list.map((x) => [state.notes.indexOf(x), date(x.stamp)]),
      Number(index)
    )}</select>${older ? btn((compare ? 'memory:' : 'compare:') + index, compare ? 'Read' : 'Compare with previous') : ''}</div><div class="prose">${body}</div>`,
    true
  );
}
function helpPage() {
  const help = [
    [
      'Where chats come from',
      'The viewer reads local sessions, archived sessions and the Codex thread index. Agent threads have their own tab. A chat may span several files. The viewer does not read ordinary ChatGPT web chats.',
    ],
    [
      'Search and navigation',
      'Press / to search, then select a result to jump to the message. Use Filters to narrow the library. Press Escape to close a dialog. Drag the sidebar edge to resize it.',
    ],
    [
      'Moving projects',
      'Reassign changes only the folder displayed in this viewer. It does not rewrite Codex, move project files or change VS Code’s sidebar. Undo the latest mapping in Projects. Actions offers a CLI command for resuming a native chat.',
    ],
    [
      'Archive and recovery',
      'Archived means Codex archived it. Backup only means the viewer still has a saved copy. Browse any version in Backup vault, export a ZIP, or import it into another viewer. Import never overwrites a native conversation.',
    ],
    [
      'What gets saved',
      'The viewer stores a local search index, personal annotations, folder mappings and memory versions. The vault holds separate original transcripts. On Windows, enable Prompt & answer backups to keep saving with the server closed. Back up the viewer data folder separately to keep annotations.',
    ],
    [
      'Privacy',
      'Everything runs locally. The library, vault and exports are unencrypted. Redacted export is best effort; always review before sharing. Only open links you trust. No telemetry or automatic model calls.',
    ],
  ];
  main.innerHTML = `<div class="page stack">${heading('Help & settings', 'Codex Chat Viewer · 1.0')}
 <div class="card pad stack"><h3>Codex home</h3><div class="notice break">${esc(state.home)}</div><p class="muted">Set CODEX_HOME before starting to use another profile. Use a separate VIEWER_HOME for each profile.</p>
 <div class="actions">${btn('theme', 'Toggle theme', 'moon')}${btn('refresh', 'Refresh index', 'refresh')}${btn('go:vault', 'Backup settings', 'vault')}</div></div>
 ${help.map(([t, d]) => `<div class="card pad"><h3>${t}</h3><p class="description">${d}</p></div>`).join('')}</div>`;
}
async function routePage(keep = false) {
  const ticket = ++epoch,
    scroll = main.scrollTop;
  const oldPage = page;
  [page, param = '', sub = ''] = (location.hash.slice(1) || 'home').split('/');
  if (!keep) {
    if (page === 'chat' && oldPage !== 'chat') {
      lastScroll = scroll;
    }
    if (page !== 'chat') previous = location.hash.slice(1) || 'home';
    if (page !== 'search') query = '';
    if (page !== 'chat' && oldPage !== 'chat') {
      section = 'all';
      filters = {};
    }
    chatTab = sub === 'files' ? 'Files' : 'Chat';
    expanded = false;
  }
  document.body.classList.remove('open');
  chrome();
  main.onscroll = null;
  if (page === 'chat') {
    if (!keep) main.innerHTML = empty('Opening chat', 'Loading conversation…');
    const res = await api('chat', { id: param });
    if (ticket !== epoch) return;
    current = find(param) || { ...res.info, personal: {} };
    items = res.items;
    displayChat();
    main.onscroll = () => {
      pin();
      if (chatTab === 'Chat') localStorage.setItem('pos:' + param + ':' + only, String(main.scrollTop));
    };
    if (!keep && /^\d+$/.test(sub)) return jump(+sub);
  } else if (page === 'bookmarks') {
    main.innerHTML = `<div class="page">${heading('Bookmarks', 'Jump back to messages you saved.')}<div class="card">${threads.flatMap((x) => (x.personal.marks || []).map((n) => line(`<a href="#chat/${x.id}/${n}">${esc(titleOf(x))} · Item ${n + 1}</a><div class="small truncate">${esc(x.personal.excerpts?.[n])}</div>`, ib('unmark:' + x.id + ',' + n, 'close', 'Remove bookmark')))).join('') || empty('No bookmarks yet', 'Use the bookmark icon next to a message.', 'bookmark')}</div></div>`;
  } else
    (
      ({
        home: listPage,
        project: listPage,
        archive: listPage,
        favorites: listPage,
        search: searchPage,
        projects: projectsPage,
        analytics,
        files: filesPage,
        memory: memoryPage,
        help: helpPage,
        vault: vaultPage,
      })[page] || listPage
    )();
  main.scrollTop = keep
    ? scroll
    : page === 'chat' && chatTab === 'Chat'
      ? Number(localStorage.getItem('pos:' + param + ':' + only) || 0)
      : oldPage === 'chat' && page !== 'chat'
        ? lastScroll
        : 0;
  if (page === 'search' && !keep) {
    $('#global').focus();
    $('#global').setSelectionRange(query.length, query.length);
  }
}
function editDialog() {
  const p = current.personal;
  modal(
    'Organize conversation',
    `<label>Display title</label>${input('title', p.title, current.title)}<label>Tags, separated by commas</label>${input('tags', (p.tags || []).join(', '), 'research, ideas')}<label>Private notes</label><textarea id="notes">${esc(p.note)}</textarea><small>These changes are saved in the viewer only.</small>${btn('saveedit', 'Save changes', 'check', 'primary')}`
  );
}
function mapDialog(ids) {
  mapIds = ids;
  prefix = '';
  modal(
    'Reassign in viewer',
    `<p>Group ${ids.length} conversation(s) under a different local folder. Native Codex history and project files will not change.</p>${input('target', find(ids[0]).cwd, 'Absolute path to the new folder')}${btn('previewmap', 'Preview changes', 'right', 'primary')}`
  );
}
async function bookmark(x, n) {
  const marks = new Set(x.personal.marks || []),
    excerpts = { ...x.personal.excerpts };
  if (marks.has(n)) {
    marks.delete(n);
    delete excerpts[n];
  } else {
    marks.add(n);
    excerpts[n] = items[n].excerpt;
  }
  const s = await api('meta', { id: x.id, values: { marks: [...marks], excerpts } });
  update(s);
  chrome();
  if (page === 'bookmarks') await routePage(true);
  else $("[data-a='mark:" + n + "']")?.classList.toggle('on', marks.has(n));
  toast(marks.has(n) ? 'Bookmark saved' : 'Bookmark removed');
}
async function download(id, format, only = false, safe = false, ids) {
  const blob = await api('export', { id, ids, format, only, safe });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'codex-' + id.slice(0, 12) + (safe ? '-redacted' : '') + '.' + format;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  dlg.close();
}
async function copyText(s) {
  try {
    await navigator.clipboard.writeText(s);
    toast('Copied');
  } catch {
    modal('Copy text', '<textarea readonly>' + esc(s) + '</textarea>');
    $('dialog textarea').select();
  }
}
async function act(action, el) {
  const [a, v] = action.split(':');
  if (a === 'go') {
    dlg.close();
    go(v);
    return;
  }
  if (a === 'close') dlg.close();
  if (a === 'menu') document.body.classList.toggle(innerWidth <= 880 ? 'open' : 'closed');
  if (a === 'theme') {
    localStorage.theme = document.documentElement.classList.toggle('dark') ? 'dark' : 'light';
    chrome();
  }
  if (a === 'refresh') {
    toast('Refreshing…');
    await change('refresh', {}, 'Library refreshed');
  }
  if (a === 'filters') filterDialog();
  if (a === 'sort') {
    ascending = !ascending;
    listPage();
  }
  if (a === 'tab') {
    section = v;
    listPage();
  }
  if (a === 'resetfilters' || a === 'applyfilters') {
    filters =
      a === 'resetfilters'
        ? {}
        : Object.fromEntries(
            ['project', 'model', 'client', 'tag', 'after', 'error'].map((k) => [
              k,
              k === 'error' ? $('#f-error').checked : $('#f-' + k).value,
            ])
          );
    dlg.close();
    listPage();
  }
  if (a === 'star') {
    const x = find(v);
    update(await api('meta', { id: v, values: { star: !x.personal.star } }));
    chrome();
    if (page === 'favorites') listPage();
    else {
      el.classList.toggle('on');
      el.title = find(v).personal.star ? 'Remove favorite' : 'Add favorite';
      el.setAttribute('aria-label', el.title);
    }
  }
  if (a === 'back') go(previous);
  if (a === 'chatTab') {
    chatTab = v;
    displayChat();
  }
  if (a === 'jump') jump(+v);
  if (a === 'expand') {
    expanded = !expanded;
    $$('details.step').forEach((x) => (x.open = expanded));
    el.textContent = expanded ? 'Collapse steps' : 'Expand steps';
  }
  if (a === 'mark') await bookmark(current, +v);
  if (a === 'unmark') {
    const [id, n] = v.split(',');
    await bookmark(find(id), +n);
  }
  if (a === 'copy') {
    const x = items[+v];
    if (x.more) await act('more:' + v, $('#m' + v + ' [data-a^="more:"]'));
    await copyText($('#m' + v + ' .prose').innerText);
  }
  if (a === 'more') {
    const i = (await api('chat', { id: param, n: +v })).items[0];
    items[v] = i;
    const node = $('#m' + v);
    node.querySelector('.prose').innerHTML =
      i.html + (i.images || []).map((s) => '<img alt="Attachment" src="' + esc(s) + '">').join('');
    el.remove();
  }
  if (a === 'edit') editDialog();
  if (a === 'saveedit')
    await change(
      'meta',
      {
        id: current.id,
        values: {
          title: $('#title').value.trim(),
          tags: $('#tags')
            .value.split(',')
            .map((t) => t.trim())
            .filter(Boolean),
          note: $('#notes').value.trim(),
        },
      },
      'Saved locally'
    );
  if (a === 'actions') {
    const cwd = current.cwd || '';
    const win = state.platform === 'win32';
    const quote = (s) => "'" + s.replaceAll("'", win ? "''" : "'\\''") + "'";
    const cli = state.executable ? (win ? '& ' : '') + quote(state.executable) : 'codex';
    const command = (verb) => cli + ' ' + verb + ' ' + current.id + (cwd ? ' --cd ' + quote(cwd) : '');
    modal(
      'Conversation actions',
      btn('mapone', 'Reassign in viewer', 'folder') +
        btn('go:project/' + current.id, 'View project', 'folder') +
        (cwd && !current.backup
          ? `<a class="btn" href="vscode://file/${cwd
              .replaceAll('\\', '/')
              .split('/')
              .map((x) => encodeURIComponent(x))
              .join('/')}">Open workspace in VS Code</a>`
          : '') +
        (!current.backup && !current.archived
          ? `<h3>Continue in Codex CLI</h3><small>${win ? 'PowerShell' : 'Shell'} commands. Review the folder before running. Fork creates a new thread. Neither action relocates VS Code’s registration.</small><pre id="cmd">${esc(command('resume'))}</pre>${btn('copycmd', 'Copy resume command', 'copy')}<pre id="forkcmd">${esc(command('fork'))}</pre>${btn('copyfork', 'Copy fork command', 'branch')}`
          : '') +
        (state.executable && current.archived && !current.backup && current.segments === 1
          ? btn('unarchive', 'Unarchive in Codex', 'archive')
          : '')
    );
  }
  if (a === 'copyfork') {
    await copyText($('#forkcmd').textContent);
    dlg.close();
  }
  if (a === 'unarchive') {
    modal(
      'Unarchive in Codex?',
      `<strong class="break">${esc(titleOf(current))}</strong><p>This saves a vault copy, then starts the installed Codex app server to move the original archived thread back into active sessions. Codex may update its index and load its configuration. This does not guarantee visibility in VS Code Agent Host.</p><small class="break">${esc(state.executable)}</small>${btn('confirmrestore', 'Back up and unarchive', 'archive', 'primary')}`
    );
  }
  if (a === 'confirmrestore') {
    el.disabled = true;
    try {
      await change('unarchive', { id: current.id }, 'Codex confirmed the thread is active');
    } finally {
      el.disabled = false;
    }
  }
  if (a === 'copycmd') {
    await copyText($('#cmd').textContent);
    dlg.close();
  }
  if (a === 'mapone') mapDialog([current.id]);
  if (a === 'mapgroup') mapDialog(threads.filter((x) => x.cwd === find(v).cwd).map((x) => x.id));
  if (a === 'bulk') {
    modal(
      'Move a group of projects',
      `<p>Replace an old parent folder in all matching viewer paths. Each project keeps its relative subfolder. All new folders must exist.</p>${input('prefix', '', 'Old parent folder')}${input('target', '', 'New parent folder')}${btn('previewmap', 'Preview changes', 'right', 'primary')}`
    );
  }
  if (a === 'previewmap') {
    mapTarget = $('#target').value;
    prefix = $('#prefix')?.value.trim() || '';
    if ($('#prefix') && !prefix) throw Error('Enter the old parent folder.');
    const plan = (mapPlan = await api('map', { ids: mapIds, prefix, target: mapTarget }));
    modal(
      'Review reassignment',
      group(plan, (x) => x.from)
        .map(
          ([from, changes]) =>
            `<div class="notice">${esc(from)} → ${esc(changes[0].to)}</div>${changes.map((x) => '<div class="truncate">' + esc(titleOf(find(x.id))) + '</div>').join('')}`
        )
        .join('') + btn('applymap', 'Reassign in viewer', 'check', 'primary')
    );
  }
  if (a === 'applymap')
    await change(
      'map',
      { ids: mapIds, target: mapTarget, prefix, plan: mapPlan, apply: true },
      'Viewer mapping saved'
    );
  if (a === 'history')
    modal(
      'Reassignment history',
      (state.history.length ? btn('undo', 'Undo most recent', 'back') : 'No reassignments yet.') +
        state.history
          .map(
            (h) =>
              `<div class="notice">${date(h.stamp)} · ${h.changes.length} chats<br>${esc(h.changes[0].from)} → ${esc(h.changes[0].to)}</div>`
          )
          .join('')
    );
  if (a === 'undo') await change('undo', {}, 'Reassignment undone');
  if (a === 'export')
    modal(
      'Export conversation',
      check('exportonly', 'Conversation only', only) +
        check('safe', 'Redact common secrets and home directories', false) +
        '<small>Redaction forces conversation-only mode and omits images. Review before sharing. Raw files and ZIPs always contain original data.</small>' +
        btn('download:html', 'Offline HTML · print to PDF', 'download', 'primary') +
        btn('download:md', 'Markdown', 'download') +
        (current.segments === 1 ? btn('download:jsonl', 'Original JSONL', 'file') : '') +
        btn('download:zip', 'Portable ZIP · all segments', 'archive')
    );
  if (a === 'download') await download(param, v, $('#exportonly').checked, $('#safe').checked);
  if (a === 'zip') await download(v, 'zip');
  if (a === 'allzip' || a === 'projectzip') {
    const ids = threads.filter((x) => a === 'allzip' || x.cwd === find(v).cwd).map((x) => x.id);
    modal(
      'Export original transcripts',
      `<p>Include ${ids.length} conversations with their original segments. This includes tool output and can contain secrets. Personal notes and viewer mappings are not included.</p>${btn('bundle:' + (v || ''), 'Download ZIP', 'download', 'primary')}`
    );
  }
  if (a === 'bundle') {
    el.disabled = true;
    try {
      await download(
        'library',
        'zip',
        false,
        false,
        threads.filter((x) => !v || x.cwd === find(v).cwd).map((x) => x.id)
      );
    } finally {
      el.disabled = false;
    }
  }
  if (a === 'enablebg')
    modal(
      'Enable background backup?',
      `<p>This installs a local Node helper in the viewer data folder and adds a shortcut to your Windows Startup folder. It watches local Codex transcripts and saves changed chats here:</p><div class="notice">${esc(state.vault)}</div><p>Turn it off here to stop the helper and remove the shortcut. Your existing backups and Codex hooks are not changed.</p>${btn('confirmbg', 'Enable and start', 'shield', 'primary')}`
    );
  if (a === 'confirmbg' || a === 'disablebg') {
    el.disabled = true;
    try {
      await change(
        'background',
        { enabled: a === 'confirmbg' },
        a === 'confirmbg' ? 'Background backup started' : 'Background backup disabled'
      );
    } finally {
      el.disabled = false;
    }
  }
  if (a === 'backup') {
    toast('Saving snapshots…');
    await change('backup', {});
    toast(
      state.log[0].errors.length
        ? 'Some backups failed — see log'
        : state.log[0].added + ' new versions saved'
    );
  }
  if (a === 'verify') {
    const r = await api('verify');
    modal(
      'Vault verification',
      `<p>${r.count} objects verified. ${r.errors.length} errors.</p><div class="break">${esc(r.errors.join('\n'))}</div>`
    );
  }
  if (a === 'vaultdir')
    modal(
      'Choose vault folder',
      '<p>Enter an empty directory or an existing viewer vault. Previous copies stay in the old folder. Switching does not move them.</p>' +
        input('dest', state.vault) +
        btn('setvault', 'Use this folder', 'folder', 'primary')
    );
  if (a === 'setvault') await change('vault', { dir: $('#dest').value }, 'Vault location updated');
  if (a === 'import') $('#zip').click();
  if (a === 'memory' || a === 'compare') await showMemory(+v, a === 'compare');
}
function toast(text) {
  clearTimeout(toastTimeout);
  $('#toast').textContent = text;
  toastTimeout = setTimeout(() => ($('#toast').textContent = ''), 4200);
}
function failure(e) {
  if (dlg.open) {
    let el = $('#dialog .failure');
    if (!el) {
      el = document.createElement('p');
      el.className = 'failure warn break';
      dlg.append(el);
    }
    el.textContent = e.message;
  } else toast(e.message);
}
function modal(title, body, wide = false) {
  dlg.className = wide ? 'wide' : '';
  dlg.innerHTML = `<div class="spread"><h2>${esc(title)}</h2>${ib('close', 'close', 'Close')}</div><div class="stack">${body}</div>`;
  if (!dlg.open) dlg.showModal();
  dlg.scrollTop = 0;
}
async function api(action, q = {}) {
  const res = await fetch('/api/' + action, {
    method: 'POST',
    headers: { 'X-Viewer': token },
    body: q instanceof File ? q : JSON.stringify(q),
  });
  if (!res.ok) throw Error((await res.json()).error || 'Request failed');
  return action === 'export' ? res.blob() : res.json();
}
function update(s) {
  state = s;
  threads = s.threads;
  projects = group(threads, (x) => x.cwd).map(([cwd, list]) => ({ cwd, list }));
  if (current && param === current.id) current = find(current.id) || current;
}
async function change(action, q, message) {
  const s = await api(action, q);
  update(s);
  dlg.close();
  await routePage(true);
  if (message) toast(message);
}
function nav(route, k, title, n, active = page === route) {
  return `<button data-a="go:${route}" class="${active ? 'selected' : ''}">${icon(k)}<span class="truncate">${esc(title)}</span>${n == null ? '' : '<small>' + n + '</small>'}</button>`;
}
function chrome() {
  const side = $('#side'),
    scroll = $('#side nav')?.scrollTop || 0;
  side.innerHTML = `<div class="brand"><span class="logo">${icon('logo', 23)}</span>Codex Chat Viewer</div>
 <nav><div class="caption">Library</div>
 ${nav('home', 'chats', 'Conversations', mainThreads().length, page === 'home' || page === 'chat')}
 ${nav('favorites', 'star', 'Favorites', threads.filter((x) => x.personal.star).length)}
 ${nav(
   'bookmarks',
   'bookmark',
   'Bookmarks',
   threads.reduce((n, x) => n + (x.personal.marks?.length || 0), 0)
 )}
 ${nav('archive', 'archive', 'Archived', threads.filter((x) => x.archived).length)}
 <div class="caption">Workspace</div>
 ${nav('projects', 'folder', 'Projects', projects.length, page === 'projects' || page === 'project')}
 ${nav('files', 'file', 'File history')}
 ${nav('analytics', 'chart', 'Analytics')}
 ${nav('memory', 'book', 'Memories')}
 ${nav('vault', 'vault', 'Backup vault')}
 <div class="caption">Recent projects</div>
 ${[...projects]
   .sort((a, b) => b.list[0].updated - a.list[0].updated)
   .slice(0, 7)
   .map(
     (g) =>
       `<button title="${esc(g.cwd)}" data-a="go:project/${g.list[0].id}" class="${page === 'project' && find(param)?.cwd === g.cwd ? 'selected' : ''}"><i class="project-dot" style="--color:${color(projectIndex(g.cwd))}"></i><span class="truncate">${esc(name(g.cwd))}</span><small>${g.list.length}</small></button>`
   )
   .join('')}</nav>
 <footer>${nav('help', 'help', 'Help & settings')}<div class="flex local"><i class="dot"></i> ${demo ? 'Demo library' : 'Local only'}</div></footer><div id="resize"></div>`;
  $('#side nav').scrollTop = scroll;
  const crumbs = {
    home: 'Conversations',
    favorites: 'Favorites',
    archive: 'Archived',
    bookmarks: 'Bookmarks',
    analytics: 'Analytics',
    projects: 'Projects',
    files: 'File history',
    project: 'Projects',
    memory: 'Memories',
    vault: 'Backup vault',
    chat: 'Conversation',
    help: 'Help & settings',
    search: 'Search',
  };
  $('#top').innerHTML =
    `<div class="flex">${ib('menu', 'panel', 'Toggle sidebar')}<div class="flex crumb"><button class="muted" data-a="go:home">Library</button>${icon('right', 14)}<strong>${crumbs[page] || 'Library'}</strong></div></div>
 <div class="global">${icon('search')}${input('global', query, 'Search all conversations…')}<kbd>/</kbd></div>
 <div class="flex">${ib('refresh', 'refresh', 'Refresh library · ' + date(state.scanned))}${ib('theme', document.documentElement.classList.contains('dark') ? 'sun' : 'moon', 'Toggle color theme')}</div>`;
  $('#resize').onpointerdown = (e) => {
    e.preventDefault();
    document.onpointermove = (ev) => {
      const width = Math.max(210, Math.min(390, ev.clientX));
      localStorage.width = width;
      document.documentElement.style.setProperty('--side', width + 'px');
    };
    document.onpointerup = () => (document.onpointermove = null);
  };
}
function activity(list) {
  const days = Array.from({ length: 14 }, (_, i) => {
    const d = new Date();
    d.setDate(d.getDate() - 13 + i);
    return { t: +d, n: list.filter((x) => day(x.updated) === day(d)).length };
  });
  const max = Math.max(1, ...days.map((x) => x.n));
  return `<div class="card pad"><div class="spread"><h3>Activity</h3><small>Last 14 days</small></div>
 <div class="barplot">${days.map((x) => `<i class="${x.n ? '' : 'zero'}" title="${day(x.t)} · ${x.n} chats" style="height:${(x.n / max) * 95}%"></i>`).join('')}</div>
 <div class="spread axis"><span>${day(days[0].t).split(',')[0]}</span><span>Today</span></div>
 <div class="sep"></div><div class="mini"><div><strong>${fmt(sum(list, 'questions'))}</strong><small>Prompts</small></div><div><strong title="${fmt(sum(list, 'tokens'))}">${compact(sum(list, 'tokens'))}</strong><small>Tokens</small></div></div></div>`;
}
function rail() {
  const saved = threads.filter((x) => x.saved).length;
  return `<div class="rail">${activity(threads)}
 <div class="card pad"><div class="spread"><h3>Top projects</h3>${link('go:projects', 'View all')}</div>
 ${
   projects
     .slice(0, 4)
     .map(
       (g, i) =>
         `<button class="projectline" data-a="go:project/${g.list[0].id}" style="--color:${color(i)}"><div class="spread"><span class="truncate">${esc(name(g.cwd))}</span><small>${g.list.length}</small></div><div class="meter"><div style="width:${(100 * g.list.length) / projects[0].list.length}%"></div></div></button>`
     )
     .join('') || '<p>No projects yet.</p>'
 }</div>
 <div class="card pad"><div class="flex green">${icon('shield', 20)}<h3>Backup vault</h3></div><p>${saved ? fmt(saved) + ' of ' + threads.length + ' conversations have a saved copy.' : 'Keep a separate copy of your conversations, even if they’re deleted in Codex.'}</p>${link('go:vault', saved ? 'Manage backups' : 'Set up backups')}</div></div>`;
}
function row(x) {
  const c = color(projectIndex(x.cwd));
  const preview = x.personal.note || x.preview || 'No message preview';
  return `<div class="row" style="--color:${c}"><div class="bubble">${icon(x.isAgent ? 'branch' : 'chat', 20)}</div>
 <div class="grow"><a class="title truncate" href="#chat/${x.id}" dir="auto">${esc(titleOf(x))}</a>
 <div class="preview truncate" dir="auto">${esc(preview.replace(/[*#\x60>]/g, '').trim())}</div>
 <div class="meta"><span class="tag truncate" title="${esc(x.cwd)}">${esc(name(x.cwd))}</span>
 <span>${icon('chat', 14)} ${x.questions + x.answers}</span>${x.model ? `<span class="optional">${icon('box', 14)} ${esc(x.model)}</span>` : ''}
 ${x.backup ? '<span>Backup only</span>' : x.archived ? '<span>Archived</span>' : ''}${x.issues.length ? '<span class="warn" title="' + esc(x.issues.join(', ')) + '">' + icon('alert', 14) + '</span>' : ''}
 ${(x.personal.tags || []).map((t) => '<span>#' + esc(t) + '</span>').join('')}</div></div>
 <div class="tail"><span class="time" title="${date(x.updated)}">${ago(x.updated)}</span>${ib('star:' + x.id, 'star', x.personal.star ? 'Remove favorite' : 'Add favorite', x.personal.star)}</div></div>`;
}
function tab(k, t, n, sel = section, a = 'tab') {
  return `<button class="${k === sel ? 'active' : ''}" data-a="${a}:${k}">${esc(t)}${n != null ? '<small>' + n + '</small>' : ''}</button>`;
}
function listPage() {
  const g = projects.find((g) => g.cwd === find(param)?.cwd);
  let list =
    page === 'project'
      ? g?.list || []
      : page === 'favorites'
        ? threads.filter((x) => x.personal.star)
        : page === 'archive'
          ? threads.filter((x) => x.archived)
          : threads;
  const [title, desc] = {
    project: [name(g?.cwd), g?.cwd],
    favorites: ['Favorites', 'Conversations you’ve starred.'],
    archive: ['Archived', 'Threads archived in Codex, separate from your backup vault.'],
    home: ['Conversations', 'Browse and search your local Codex history.'],
  }[page];
  const base = page === 'home' ? list.filter((x) => !x.isAgent) : list;
  const agents = list.filter((x) => x.isAgent),
    backups = list.filter((x) => x.backup);
  const tabs =
    page === 'home'
      ? tab('all', 'All chats', base.length) +
        tab('agents', 'Agents', agents.length) +
        tab('backup', 'Backup only', backups.length)
      : tab('all', 'All chats', base.length);
  list = section === 'agents' ? agents : section === 'backup' ? backups : base;
  list = list.filter(
    (x) =>
      (!filters.model || x.model === filters.model) &&
      (!filters.client || x.client === filters.client) &&
      (!filters.project || x.cwd === filters.project) &&
      (!filters.tag || x.personal.tags?.includes(filters.tag)) &&
      (!filters.error || x.errors || x.interrupts) &&
      (!filters.after || x.updated >= Date.parse(filters.after + 'T00:00:00'))
  );
  if (ascending) list = [...list].reverse();
  const y = new Date();
  y.setDate(y.getDate() - 1);
  let last = '';
  const rows = list
    .map((x) => {
      const d = day(x.updated);
      const txt = d === day(Date.now()) ? 'Today' : d === day(y) ? 'Yesterday' : d;
      const h = d !== last ? '<div class="day">' + txt + '</div>' : '';
      last = d;
      return h + row(x);
    })
    .join('');
  const filtered = Object.values(filters).filter(Boolean).length;
  main.innerHTML = `<div class="page">${heading(title, desc, (g && page === 'project' ? btn('projectzip:' + param, 'ZIP', 'download') + btn('mapgroup:' + param, 'Reassign', 'folder') : '') + btn('filters', filtered ? 'Filters · ' + filtered : 'Filters', 'filter') + btn('sort', ascending ? 'Oldest first' : 'Newest first', 'sort'), list.length)}
 ${state.warnings.length ? '<div class="notice warn">' + esc(state.warnings[0]) + ' ' + link('go:projects', 'Review') + '</div><br>' : ''}
 <div class="layout"><div class="card"><div class="tabs">${tabs}</div>${rows || empty('No conversations here', filtered ? 'Try clearing the filters.' : page === 'home' && section === 'all' ? 'Check the Codex home in Help & settings.' : 'This collection is empty.')}</div>${rail()}</div></div>`;
}
function filterDialog() {
  function choose(k, t, values) {
    return `<label>${t}<select id="f-${k}" class="grow">${options([['', 'Any'], ...[...new Set(values.filter(Boolean))].map((x) => [x, x])], filters[k])}</select></label>`;
  }
  modal(
    'Filter conversations',
    choose(
      'project',
      'Project',
      threads.map((x) => x.cwd)
    ) +
      choose(
        'model',
        'Model',
        threads.map((x) => x.model)
      ) +
      choose(
        'client',
        'Client',
        threads.map((x) => x.client)
      ) +
      choose(
        'tag',
        'Tag',
        threads.flatMap((x) => x.personal.tags || [])
      ) +
      `<label>Updated since <input type="date" id="f-after" value="${esc(filters.after)}"></label>` +
      check('f-error', 'Errors or interruptions only', filters.error) +
      '<div class="spread">' +
      btn('resetfilters', 'Clear all') +
      btn('applyfilters', 'Apply filters', '', 'primary') +
      '</div>'
  );
}

function message(i) {
  const isMsg = ['user', 'answer', 'note'].includes(i.kind);
  const isMarked = current.personal?.marks?.includes(i.n);
  const tools =
    ib('copy:' + i.n, 'copy', 'Copy text') +
    (param === current.id ? ib('mark:' + i.n, 'bookmark', 'Bookmark message', isMarked) : '');
  const id = 'id="m' + i.n + '" data-n="' + i.n + '"';
  const body = `<div class="prose">${i.html}${(i.images || []).map((s) => '<img alt="Attachment" loading="lazy" src="' + esc(s) + '">').join('')}</div>${i.more ? btn('more:' + i.n, 'Show full content') : ''}`;
  if (isMsg)
    return `<article ${id} class="msg ${i.kind}"><div class="spread who"><div class="flex"><strong>${labels[i.kind]}</strong><small>${clock(i.time)}</small></div><div>${tools}</div></div>${body}</article>`;
  return `<details ${id} class="step" ${expanded || (i.kind === 'edit' && i.bytes < 1800) ? 'open' : ''}><summary class="${i.status === 'failed' || i.kind === 'error' ? 'warn' : ''}">${icon({ edit: 'file', command: 'terminal', agent: 'branch', error: 'alert' }[i.kind] || 'info', 15)} ${esc(i.action || labels[i.kind])} · ${esc(i.label || '')} ${esc(i.status)} ${i.exit != null ? ' · exit ' + esc(i.exit) : ''}</summary>
 <div class="spread"><small>${date(i.time)}</small><div>${tools}</div></div>${body}${find(i.target) ? link('go:chat/' + i.target, 'Open agent') : ''}</details>`;
}
function transcript() {
  let steps = [],
    html = '',
    time = 0;
  function flush() {
    if (!steps.length) return;
    html += `<details class="step group" ${expanded ? 'open' : ''}><summary>${icon('terminal', 15)} ${steps.length} ${steps.length === 1 ? 'step' : 'steps'} · ${group(
      steps,
      (i) => labels[i.kind]
    )
      .map(([k, a]) => k + ' × ' + a.length)
      .join(
        ', '
      )}${steps.some((i) => i.status === 'failed') ? ' · Failed step' : ''}</summary>${steps.map(message).join('')}</details>`;
    steps = [];
  }
  for (const i of items) {
    if (only && !['user', 'answer'].includes(i.kind)) continue;
    if (!time || day(time) !== day(i.time) || i.time - time >= 1800000) {
      flush();
      html +=
        '<div class="gap">' +
        (!time || day(time) !== day(i.time)
          ? date(i.time)
          : Math.round((i.time - time) / 60000) + ' minutes later') +
        '</div>';
    }
    time = i.time;
    if (['tool', 'command', 'agent'].includes(i.kind)) steps.push(i);
    else {
      flush();
      html += message(i);
    }
  }
  flush();
  return (
    '<div class="thread"><button id="pin" class="pin"></button>' +
    (html || empty('No messages in this view', 'Try showing all steps.')) +
    '</div>'
  );
}
function family() {
  const visited = new Set();
  let root = current;
  while (find(root.parent) && !visited.has(root.parent)) {
    visited.add(root.id);
    root = find(root.parent);
  }
  visited.clear();
  function tree(x, depth) {
    if (visited.has(x.id)) return '';
    visited.add(x.id);
    return (
      `<div style="padding-left:${Math.min(depth, 6) * 22}px">${row(x)}</div>` +
      threads
        .filter((t) => t.parent === x.id)
        .map((t) => tree(t, depth + 1))
        .join('')
    );
  }
  const cards = tree(find(root.id) || { ...root, personal: {} }, 0);
  const familyThreads = threads.filter((x) => visited.has(x.id));
  if (familyThreads.length < 2) return '<div class="card">' + cards + '</div>';
  const start = Math.min(...familyThreads.map((x) => x.started || x.updated));
  const end = Math.max(start + 1, ...familyThreads.map((x) => x.updated));
  const bars = familyThreads
    .map((x, i) => {
      const left = Math.max(0, (100 * ((x.started || x.updated) - start)) / (end - start));
      const width = Math.max(1, (100 * (x.updated - start)) / (end - start) - left);
      return `<a class="projectline" href="#chat/${x.id}" style="--color:${color(i)}"><div class="spread"><b class="truncate">${esc(x.agent || titleOf(x))}</b><small>${clock(x.started || x.updated)} – ${clock(x.updated)}</small></div><div class="meter"><div style="width:${width}%;margin-left:${left}%"></div></div></a>`;
    })
    .join('');
  return `<div class="stack"><div class="card pad"><h3>Agent timeline</h3><small>First record to last update, including idle time.</small>${bars}</div><div class="card">${cards}</div></div>`;
}
function displayChat() {
  const c = current,
    snap = c.snapshot && param !== c.id;
  const tabs = ['Chat', 'Files', 'Family', 'Details'];
  const details = [
    ['Thread ID', c.id],
    ['Workspace', c.cwd],
    ['Original folder', c.original],
    ['Client', c.client],
    ['Runtime', c.version],
    ['Model', c.model],
    ['Effort', c.effort],
    ['Branch', c.branch],
    ['First record', date(c.started || c.updated)],
    ['Updated', date(c.updated)],
    ['Recorded duration', Math.round(c.duration / 1000) + 's'],
    ['Questions / answers', c.questions + ' / ' + c.answers],
    ['Steps', c.steps],
    ['Interruptions', c.interrupts],
    ['Errors', c.errors],
    ['Reasoning events', c.thinking],
    ['Input tokens', fmt(c.input)],
    ['Cached input', fmt(c.cached)],
    ['Output tokens', fmt(c.output)],
    ['Reasoning tokens', fmt(c.reasoning)],
    ['Total tokens', fmt(c.tokens)],
    ['History segments', c.segments],
    ['Size', bytes(c.bytes)],
    ['Issues', c.issues.join(', ')],
    ['Notes', c.personal?.note],
  ];
  const edits = items.filter((i) => i.kind === 'edit');
  main.innerHTML = `<div class="reader">
 <div class="actions">${btn('back', 'Back', 'back')}<div class="grow"></div>${snap ? '' : ib('star:' + c.id, 'star', 'Favorite', c.personal?.star) + ib('edit', 'edit', 'Title, tags & notes') + btn('actions', 'Actions', 'down')}${btn('export', 'Export', 'download')}</div>
 <h1 dir="auto">${esc(titleOf(c))}</h1>
 <div class="flex wrap muted small"><span class="pill green">${esc(name(c.cwd))}</span>${esc(c.model || 'Codex')} · ${date(c.updated)} · ${c.steps} steps ${c.backup ? ' · Saved copy' : ''}</div>
 <div class="tabs">${tabs.map((k) => tab(k, k, k === 'Files' ? edits.length : null, chatTab, 'chatTab')).join('')}</div>
 <div style="height:16px"></div>${
   chatTab === 'Chat'
     ? `<div class="spread wrap">${check('only', 'Conversation only', only)}${only ? '' : btn('expand', expanded ? 'Collapse steps' : 'Expand steps')}</div>${transcript()}`
     : chatTab === 'Files'
       ? edits.map(message).join('') ||
         empty('No file changes', 'No structured patches were recorded.', 'file')
       : chatTab === 'Family'
         ? family()
         : '<div class="card">' +
           details
             .filter((x) => x[1] !== undefined && x[1] !== '')
             .map(([k, v]) => line('<small>' + k + '</small><div class="break">' + esc(v) + '</div>'))
             .join('') +
           '</div>'
 }</div>`;
}
function jump(n) {
  if (!$('#m' + n)) {
    only = false;
    chatTab = 'Chat';
    displayChat();
  }
  const el = $('#m' + n);
  if (!el) return;
  for (let node = el; node; node = node.parentElement) if (node.tagName === 'DETAILS') node.open = true;
  const hit = lastHits.find((x) => x.id === param && x.n === n);
  if (hit && previous === 'search' && !el.querySelector('.hit')) {
    const excerpt = document.createElement('div');
    excerpt.className = 'notice hit';
    excerpt.innerHTML = esc(hit.before) + '<mark>' + esc(hit.hit) + '</mark>' + esc(hit.after);
    el.querySelector('.prose')?.before(excerpt);
  }
  (el.querySelector('.hit') || el).scrollIntoView({ block: 'center' });
  el.classList.add('target');
  setTimeout(() => el.classList.remove('target'), 1800);
}
function pin() {
  const p = $('#pin');
  if (!p) return;
  const top = main.getBoundingClientRect().top;
  const messages = $$('.msg.user,.msg.answer');
  let lo = 0,
    hi = messages.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (messages[mid].getBoundingClientRect().bottom < top + 2) lo = mid + 1;
    else hi = mid;
  }
  const passed = messages[lo - 1];
  if (!passed) {
    if (p.innerHTML) p.innerHTML = '';
    p.removeAttribute('data-a');
    return;
  }
  if (p.dataset.a === 'jump:' + passed.dataset.n) return;
  const x = items[Number(passed.dataset.n)];
  p.dataset.a = 'jump:' + x.n;
  p.innerHTML = `<strong class="green">${labels[x.kind]}</strong><span class="truncate">${esc(x.excerpt)}</span>`;
}
function searchPage() {
  const s = searchOptions;
  main.innerHTML = `<div class="page">${heading('Search', 'Look through messages, commands and saved conversations.')}
 <div class="stack"><div class="actions"><select id="searchkind">${options([['', 'All content'], ...Object.entries(labels)], s.kind)}</select>${check('regex', 'Regex', s.regex)}${check('sensitive', 'Match case', s.sensitive)}${check('word', 'Whole word', s.word)}</div><div id="results"></div></div></div>`;
  runSearch();
}
let searchId = 0,
  lastHits = [];
async function runSearch() {
  const target = $('#results');
  if (!target) return;
  const id = ++searchId;
  searchOptions = {
    kind: $('#searchkind').value,
    regex: $('#regex').checked,
    sensitive: $('#sensitive').checked,
    word: $('#word').checked,
  };
  if (!query.trim()) {
    target.innerHTML = empty('Find a conversation', 'Type in the search bar above.', 'search');
    return;
  }
  target.innerHTML = '<p class="muted">Searching…</p>';
  try {
    const hits = await api('search', { ...searchOptions, text: query });
    if (id !== searchId) return;
    lastHits = hits;
    const byTitle =
      !searchOptions.kind && !searchOptions.regex
        ? threads.filter((x) =>
            [titleOf(x), x.cwd, x.personal.note, ...(x.personal.tags || [])]
              .join(' ')
              .toLowerCase()
              .includes(query.toLowerCase())
          )
        : [];
    target.innerHTML = `<div class="stack">${byTitle.length ? '<div class="card">' + byTitle.map(row).join('') + '</div>' : ''}<h3>${hits.length}${hits.length === 400 ? '+' : ''} matching messages</h3><div class="card">${hits.map((x) => line(`<a href="#chat/${x.id}/${x.n}" class="break"><b>${esc(titleOf(find(x.id)))}</b></a> <span class="pill">${labels[x.kind]}</span><div class="break">${esc(x.before)}<mark>${esc(x.hit)}</mark>${esc(x.after)}</div>`)).join('') || empty('No matching messages', 'Try a shorter query.', 'search')}</div></div>`;
  } catch (e) {
    target.textContent = e.message;
  }
}
function projectsPage() {
  main.innerHTML = `<div class="page stack">${heading('Projects', 'Group chats by workspace and review missing folders.', btn('bulk', 'Move projects', 'folder') + btn('history', 'Reassignment history', 'clock'))}
 ${state.warnings.map((x) => '<div class="notice warn">' + esc(x) + '</div>').join('')}
 <div class="cards">${projects
   .map(
     (
       { cwd, list },
       i
     ) => `<div class="card pad stack"><div class="flex"><div class="bubble" style="--color:${color(i)}">${icon('folder')}</div><h2 class="truncate">${esc(name(cwd))}</h2></div><small class="break">${esc(cwd || 'No recorded path')}</small><div>${list.length} chats · ${compact(sum(list, 'tokens'))} tokens</div>
 ${[...new Set(list.flatMap((x) => x.issues))].map((x) => '<small class="warn">' + esc(x) + '</small>').join('')}
 <div class="spread">${link('go:project/' + list[0].id, 'Browse')}${btn('mapgroup:' + list[0].id, 'Reassign')}</div></div>`
   )
   .join('')}</div></div>`;
}
function filesPage() {
  const files = new Map();
  for (const x of threads)
    for (const f of x.changes) {
      const key = /^(?:[a-z]:|\/)/i.test(f) ? f : (x.original || x.cwd) + '/' + f;
      if (!files.has(key)) files.set(key, []);
      files.get(key).push(x);
    }
  main.innerHTML = `<div class="page">${heading('File history', 'Find the conversations behind recorded edits.', input('filefilter', '', 'Filter by path…'), files.size)}<div class="card">${[...files].map(([file, list]) => `<details class="rowline"><summary class="break">${icon('file', 16)} <b>${esc(name(file))}</b> · ${list.length} chats<div class="small break">${esc(file)}</div></summary>${list.map((x) => line(`<a href="#chat/${x.id}/files">${esc(titleOf(x))}</a>`, '<small>' + day(x.updated) + '</small>')).join('')}</details>`).join('') || empty('No changes recorded', 'Structured file changes will appear here.', 'file')}</div></div>`;
}
function analytics() {
  const stats = [
    ['Conversations', mainThreads().length],
    ['Agent threads', threads.length - mainThreads().length],
    ['Recorded tokens', sum(threads, 'tokens')],
    ['Input', sum(threads, 'input')],
    ['Cached input', sum(threads, 'cached')],
    ['Output', sum(threads, 'output')],
    ['Reasoning', sum(threads, 'reasoning')],
    ['Tool steps', sum(threads, 'steps')],
    ['Interruptions', sum(threads, 'interrupts')],
    ['Errors', sum(threads, 'errors')],
  ];
  const breakdown = (t, k) =>
    `<div class="card pad"><h3>${t}</h3>${group(threads, (x) => x[k] || 'Unknown')
      .map(
        ([key, list], i) =>
          `<div class="projectline" style="--color:${color(i)}"><div class="spread"><span class="truncate">${esc(key)}</span><small>${list.length} chats · ${compact(sum(list, 'tokens'))} tokens</small></div><div class="meter"><div style="width:${(list.length / threads.length) * 100}%"></div></div></div>`
      )
      .join('')}</div>`;
  main.innerHTML = `<div class="page stack">${heading('Analytics', 'Recorded usage across local and backup-only threads. Not a billing statement.')}
 <div class="stats">${stats.map(([t, v]) => `<div class="card pad"><small>${t}</small><div class="big" title="${fmt(v)}">${compact(v)}</div></div>`).join('')}</div>
 <div class="cards">${activity(threads)}${breakdown('By model', 'model')}${breakdown('By client', 'client')}</div>
 <p class="small">Activity counts chats by last update. Cached and reasoning counts are subsets, not additional tokens. Older logs and inherited history may have incomplete or overlapping usage.</p>
 <h2>Highest token usage</h2><div class="card">${[...threads]
   .sort((a, b) => b.tokens - a.tokens)
   .slice(0, 12)
   .map((x) =>
     line(`<a href="#chat/${x.id}">${esc(titleOf(x))}</a>`, '<strong>' + fmt(x.tokens) + '</strong>')
   )
   .join('')}</div></div>`;
}

document.addEventListener('click', (e) => {
  const copy = e.target.closest('[data-copy]');
  if (copy) return copyText(copy.parentElement.nextElementSibling.innerText);
  const el = e.target.closest('[data-a]');
  if (el) act(el.dataset.a, el).catch(failure);
  if (e.target.id === 'shade') document.body.classList.remove('open');
});
document.addEventListener('change', (e) => {
  const x = e.target;
  if (x.id === 'only') {
    only = x.checked;
    localStorage.only = only;
    displayChat();
    main.scrollTop = Number(localStorage.getItem('pos:' + param + ':' + only) || 0);
  }
  if (x.id === 'auto') change('auto', { enabled: x.checked }, 'Backup setting saved').catch(failure);
  if (x.id === 'zip' && x.files[0]) change('import', x.files[0], 'Bundle imported into vault').catch(failure);
  if (x.id === 'versions') showMemory(+x.value).catch(failure);
  if (['regex', 'sensitive', 'word', 'searchkind'].includes(x.id)) runSearch();
  if (x.id === 'safe')
    $$('[data-a="download:zip"],[data-a="download:jsonl"]').forEach((b) => (b.disabled = x.checked));
});
document.addEventListener('input', (e) => {
  if (e.target.id === 'global') {
    query = e.target.value;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      if (!query && page === 'search') go('home');
      else if (page !== 'search') go('search');
      else runSearch();
    }, 240);
  }
  if (e.target.id === 'filefilter')
    $$('details.rowline').forEach(
      (x) =>
        (x.hidden = !x
          .querySelector('summary')
          .innerText.toLowerCase()
          .includes(e.target.value.toLowerCase()))
    );
});
document.addEventListener('keydown', (e) => {
  if (e.key === '/' && !dlg.open && !/INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) {
    e.preventDefault();
    $('#global')?.focus();
  }
  if (e.key === 'Escape' && !dlg.open) {
    document.body.classList.remove('open');
    if (page === 'search') go('home');
  }
});
document.documentElement.classList.toggle('dark', localStorage.theme === 'dark');
if (localStorage.width)
  document.documentElement.style.setProperty('--side', Number(localStorage.width) + 'px');
function routeError(e) {
  main.innerHTML = empty('Could not open this view', e.message, 'alert');
}
async function refreshBackupStatus() {
  if (page !== 'vault' || !state?.background?.available || dlg.open || document.hidden) return;
  const bg = await api('backgroundStatus');
  if (
    bg.checked === state.background.checked &&
    bg.running === state.background.running &&
    bg.enabled === state.background.enabled
  )
    return;
  const s = await api('state');
  if (page !== 'vault' || dlg.open) return;
  update(s);
  const top = main.scrollTop;
  vaultPage();
  main.scrollTop = top;
}
setInterval(() => refreshBackupStatus().catch(() => {}), 5000);
window.onhashchange = () => {
  clearTimeout(searchTimer);
  if (state) routePage().catch(routeError);
};
api('state')
  .then((s) => {
    update(s);
    return routePage();
  })
  .catch(routeError);
