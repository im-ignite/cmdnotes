const STORAGE_KEY = 'ps-commands';
let commands = [];
let activeTag = 'all';
let editingId = null;
let geminiKey = '';
let geminiModel = 'gemini-flash-latest';
const aiLoading = new Set();

const $ = sel => document.querySelector(sel);
const listEl = $('#list');
const tagListEl = $('#tagList');
const emptyEl = $('#empty');
const countLine = $('#count-line');
const searchEl = $('#search');

function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }

function escapeHtml(str) {
  const d = document.createElement('div');
  d.textContent = str;
  return d.innerHTML;
}

async function loadCommands() {
  try {
    const res = await window.storage.get(STORAGE_KEY, false);
    commands = res ? JSON.parse(res.value) : [];
  } catch (e) {
    commands = [];
  }
  render();

  if (geminiKey) {
    commands.filter(c => !c.aiInsight).forEach(c => fetchAiInsight(c));
  }
}

async function saveCommands() {
  try {
    await window.storage.set(STORAGE_KEY, JSON.stringify(commands), false);
  } catch (e) {
    showToast('Could not save — try again');
  }
}

function showToast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(t._timer);
  t._timer = setTimeout(() => t.classList.remove('show'), 1800);
}

const GEMINI_KEY_STORAGE = 'gemini-api-key';
const GEMINI_MODEL_STORAGE = 'gemini-model';

async function loadGeminiKey() {
  try {
    const res = await window.storage.get(GEMINI_KEY_STORAGE, false);
    geminiKey = res ? res.value : '';
  } catch (e) {
    geminiKey = '';
  }
  try {
    const res2 = await window.storage.get(GEMINI_MODEL_STORAGE, false);
    geminiModel = res2 && res2.value ? res2.value : 'gemini-flash-latest';
  } catch (e) {
    geminiModel = 'gemini-flash-latest';
  }
}

async function saveGeminiKey(key, model) {
  geminiKey = key;
  geminiModel = model || 'gemini-flash-latest';
  try {
    await window.storage.set(GEMINI_KEY_STORAGE, key, false);
    await window.storage.set(GEMINI_MODEL_STORAGE, geminiModel, false);
  } catch (e) {
    showToast('Could not save the key — try again');
  }
}

function insightHTML(kind, content) {
  if (kind === 'empty') {
    return `<div class="ai-insight-inner">
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 3v3m0 12v3m9-9h-3M6 12H3m14.5-6.5l-2 2m-9 9l-2 2m13-2l-2-2m-9-9l-2-2"/></svg>
      <span>Add a Gemini API key to see where this command is typically used.
        <span class="link-btn" id="openSettingsFromCard">Add key</span>
      </span>
    </div>`;
  }
  if (kind === 'loading') {
    return `<div class="ai-insight-inner">
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 3v3m0 12v3m9-9h-3M6 12H3m14.5-6.5l-2 2m-9 9l-2 2m13-2l-2-2m-9-9l-2-2"/></svg>
      <span>Thinking <span class="dot-flash"><span></span><span></span><span></span></span></span>
    </div>`;
  }
  if (kind === 'error') {
    return `<div class="ai-insight-inner is-error">
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
      <span>${escapeHtml(content)}</span>
    </div>`;
  }
  return `<div class="ai-insight-inner">
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 3v3m0 12v3m9-9h-3M6 12H3m14.5-6.5l-2 2m-9 9l-2 2m13-2l-2-2m-9-9l-2-2"/></svg>
    <span>${escapeHtml(content)}</span>
  </div>`;
}

function renderAiInsightHTML(cmd) {
  if (cmd.aiInsight) return insightHTML('text', cmd.aiInsight);
  if (!geminiKey) return insightHTML('empty');
  return insightHTML('loading');
}

async function fetchAiInsight(cmd) {
  if (!geminiKey) {
    updateInsightPanel(cmd.id, insightHTML('empty'));
    bindOpenSettingsLink(cmd.id);
    return;
  }
  aiLoading.add(cmd.id);
  updateInsightPanel(cmd.id, insightHTML('loading'));

  const prompt = `You are a PowerShell expert helping organize someone's personal command notebook. Given the command below, respond with ONLY a compact JSON object (no markdown, no code fences) with exactly two fields:
"title": a short, specific title (3-6 words, sentence case, no trailing punctuation) describing what the command does
"usage": under 28 words, plain English, no markdown, the real-world scenario where this command is typically used and what it accomplishes

Command:
${cmd.command}`;
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(geminiModel)}:generateContent?key=${encodeURIComponent(geminiKey)}`;

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { responseMimeType: 'application/json' }
      })
    });
    if (!res.ok) {
      const errBody = await res.json().catch(() => ({}));
      const msg = errBody?.error?.message || `Request failed (${res.status})`;
      throw new Error(msg);
    }
    const data = await res.json();
    const raw = data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
    if (!raw) throw new Error('No response from Gemini.');

    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch (e) {
      parsed = { usage: raw };
    }

    const usage = (parsed.usage || '').trim();
    const suggestedTitle = (parsed.title || '').trim().replace(/^["']|["']$/g, '');
    if (!usage) throw new Error('No response from Gemini.');

    cmd.aiInsight = usage;
    if (cmd.titleIsAuto && suggestedTitle) cmd.title = suggestedTitle;
    await saveCommands();
    render();
  } catch (e) {
    const msg = /API key not valid|API_KEY_INVALID/i.test(e.message)
      ? 'That API key looks invalid. Check it in settings.'
      : /no longer available|not found|NOT_FOUND/i.test(e.message)
      ? `That model isn't available anymore. Update the model name in settings.`
      : `Couldn't fetch an AI insight: ${e.message}`;
    updateInsightPanel(cmd.id, insightHTML('error', msg));
  } finally {
    aiLoading.delete(cmd.id);
  }
}

function updateInsightPanel(id, html) {
  const el = document.getElementById(`ai-${id}`);
  if (el) el.innerHTML = html;
}

function bindOpenSettingsLink(id) {
  const el = document.getElementById(`ai-${id}`);
  const link = el && el.querySelector('#openSettingsFromCard');
  if (link) link.addEventListener('click', openSettings);
}

function allTags() {
  const map = new Map();
  commands.forEach(c => (c.tags || []).forEach(t => map.set(t, (map.get(t) || 0) + 1)));
  return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0]));
}

function renderTags() {
  const tags = allTags();
  let html = `<div class="tag-item ${activeTag === 'all' ? 'active' : ''}" data-tag="all">
    <span>All commands</span><span class="tag-count">${commands.length}</span></div>`;
  tags.forEach(([tag, count]) => {
    html += `<div class="tag-item ${activeTag === tag ? 'active' : ''}" data-tag="${escapeHtml(tag)}">
      <span>${escapeHtml(tag)}</span><span class="tag-count">${count}</span></div>`;
  });
  tagListEl.innerHTML = html;
  tagListEl.querySelectorAll('.tag-item').forEach(el => {
    el.addEventListener('click', () => {
      activeTag = el.dataset.tag;
      render();
    });
  });
}

function filteredCommands() {
  const q = searchEl.value.trim().toLowerCase();
  return commands.filter(c => {
    const matchesTag = activeTag === 'all' || (c.tags || []).includes(activeTag);
    if (!matchesTag) return false;
    if (!q) return true;
    const hay = [c.title, c.command, c.description, ...(c.tags || [])].join(' ').toLowerCase();
    return hay.includes(q);
  }).sort((a, b) => b.createdAt - a.createdAt);
}

function render() {
  renderTags();
  const items = filteredCommands();
  countLine.textContent = items.length === 0 ? '' : `${items.length} command${items.length === 1 ? '' : 's'}`;

  if (commands.length === 0) {
    listEl.style.display = 'none';
    emptyEl.style.display = 'block';
    return;
  }
  emptyEl.style.display = 'none';
  listEl.style.display = 'flex';

  if (items.length === 0) {
    listEl.innerHTML = `<div style="text-align:center; padding:50px 0; color:var(--text-muted); font-size:13px;">No commands match your search.</div>`;
    return;
  }

  listEl.innerHTML = items.map(c => `
    <div class="card" data-id="${c.id}">
      <div class="card-head">
        <div>
          <p class="card-title">${escapeHtml(c.title)}</p>
          ${c.description ? `<p class="card-desc">${escapeHtml(c.description)}</p>` : ''}
        </div>
        <div class="card-actions">
          <button class="icon-btn edit-btn" title="Edit" aria-label="Edit command">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>
          </button>
          <button class="icon-btn danger delete-btn" title="Delete" aria-label="Delete command">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 6h18"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/></svg>
          </button>
        </div>
      </div>
      <div class="code-block">
        <div class="code-inner"><span class="prompt-tag">PS&gt;</span><span class="cmd-text">${escapeHtml(c.command)}</span></div>
        <button class="copy-btn" title="Copy command" aria-label="Copy command">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
        </button>
      </div>
      <div class="ai-insight" id="ai-${c.id}">${renderAiInsightHTML(c)}</div>
      ${(c.tags && c.tags.length) ? `<div class="card-tags">${c.tags.map(t => `<span class="tag-pill">${escapeHtml(t)}</span>`).join('')}</div>` : '<div style="height:6px"></div>'}
    </div>
  `).join('');

  listEl.querySelectorAll('.copy-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const card = btn.closest('.card');
      const cmd = commands.find(c => c.id === card.dataset.id);
      navigator.clipboard.writeText(cmd.command).then(() => {
        btn.classList.add('copied');
        btn.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="20 6 9 17 4 12"/></svg>`;
        setTimeout(() => {
          btn.classList.remove('copied');
          btn.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>`;
        }, 1400);
        showToast('Command copied');
      });
    });
  });
  listEl.querySelectorAll('.edit-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const id = btn.closest('.card').dataset.id;
      openModal(commands.find(c => c.id === id));
    });
  });
  listEl.querySelectorAll('.delete-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      const id = btn.closest('.card').dataset.id;
      commands = commands.filter(c => c.id !== id);
      await saveCommands();
      render();
      showToast('Command deleted');
    });
  });
}

function openModal(cmd) {
  editingId = cmd ? cmd.id : null;
  $('#modalTitle').textContent = cmd ? 'Edit command' : 'New command';
  const showTitleAsValue = cmd && cmd.title && !cmd.titleIsAuto;
  $('#fTitle').value = showTitleAsValue ? cmd.title : '';
  $('#fTitle').placeholder = (cmd && cmd.titleIsAuto && cmd.title) ? cmd.title + ' (AI-generated — leave blank to keep it AI-managed)' : 'e.g. List files modified today';
  $('#fCommand').value = cmd ? cmd.command : '';
  $('#fDesc').value = cmd ? (cmd.description || '') : '';
  $('#fTags').value = cmd ? (cmd.tags || []).join(', ') : '';
  const hasExtras = cmd && (showTitleAsValue || cmd.description || (cmd.tags || []).length);
  $('#moreFields').style.display = hasExtras ? 'block' : 'none';
  $('#moreToggle').textContent = hasExtras ? '− Hide title, description and tags' : '+ Add a title, description or tags';
  $('#modal-overlay').style.display = 'flex';
  setTimeout(() => $('#fCommand').focus(), 30);
}

function closeModal() {
  $('#modal-overlay').style.display = 'none';
  editingId = null;
}

function deriveTitle(command) {
  const firstLine = command.split('\n')[0].trim();
  return firstLine.length > 60 ? firstLine.slice(0, 57) + '…' : firstLine;
}

async function saveFromModal() {
  const command = $('#fCommand').value.trim();
  const typedTitle = $('#fTitle').value.trim();
  const titleIsAuto = !typedTitle;
  const description = $('#fDesc').value.trim();
  const tags = $('#fTags').value.split(',').map(t => t.trim()).filter(Boolean);

  if (!command) {
    showToast('Add a command first');
    return;
  }

  let savedCmd;
  if (editingId) {
    const idx = commands.findIndex(c => c.id === editingId);
    const commandChanged = commands[idx].command !== command;
    const title = typedTitle || (commandChanged ? deriveTitle(command) : commands[idx].title);
    commands[idx] = { ...commands[idx], title, command, description, tags, titleIsAuto };
    if (commandChanged) commands[idx].aiInsight = undefined;
    savedCmd = commands[idx];
  } else {
    const title = typedTitle || deriveTitle(command);
    savedCmd = { id: uid(), title, command, description, tags, titleIsAuto, createdAt: Date.now() };
    commands.push(savedCmd);
  }
  await saveCommands();
  closeModal();
  render();
  showToast('Command saved');

  if (!savedCmd.aiInsight) fetchAiInsight(savedCmd);
}

$('#moreToggle').addEventListener('click', () => {
  const isHidden = $('#moreFields').style.display === 'none';
  $('#moreFields').style.display = isHidden ? 'block' : 'none';
  $('#moreToggle').textContent = isHidden ? '− Hide title, description and tags' : '+ Add a title, description or tags';
});
$('#newBtn').addEventListener('click', () => openModal(null));
$('#emptyBtn').addEventListener('click', () => openModal(null));
$('#cancelBtn').addEventListener('click', closeModal);
$('#saveBtn').addEventListener('click', saveFromModal);
$('#modal-overlay').addEventListener('click', e => { if (e.target.id === 'modal-overlay') closeModal(); });
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') closeModal();
});
searchEl.addEventListener('input', render);

function openSettings() {
  $('#fApiKey').value = geminiKey;
  $('#fModel').value = geminiModel;
  $('#settings-overlay').style.display = 'flex';
  setTimeout(() => $('#fApiKey').focus(), 30);
}
function closeSettings() {
  $('#settings-overlay').style.display = 'none';
}
$('#settingsBtn').addEventListener('click', openSettings);
$('#settingsCancelBtn').addEventListener('click', closeSettings);
$('#settingsSaveBtn').addEventListener('click', async () => {
  const key = $('#fApiKey').value.trim();
  const model = $('#fModel').value.trim() || 'gemini-flash-latest';
  await saveGeminiKey(key, model);
  closeSettings();
  showToast(key ? 'API key saved' : 'API key cleared');
  render();
});
$('#settings-overlay').addEventListener('click', e => { if (e.target.id === 'settings-overlay') closeSettings(); });
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') closeSettings();
});

(async function init() {
  await loadGeminiKey();
  await loadCommands();
})();