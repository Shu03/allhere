import { TYPES, parseUrl, guessType, titleFromUrl, validateData, prepareResource, prepareBulk, verifyConnection, readRemote, commitChange, assertUnchanged } from './lib.js';

const $ = (selector) => document.querySelector(selector);
const storageKey = 'allhere.connection.v1';
const newTopicValue = '__allhere_new_topic__';
let data = null;
let config = null;
let hasSavedConnection = false;
let editing = null;
let saving = false;
let noticeTimer;

function node(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function notify(message) {
  const notice = $('#notice');
  notice.textContent = message;
  notice.hidden = false;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { notice.hidden = true; }, 6000);
}

function fillSelect(select, values, placeholder, selected = '') {
  select.replaceChildren();
  if (placeholder) select.append(new Option(placeholder, ''));
  for (const [value, label] of values) select.append(new Option(label, value));
  select.value = [...select.options].some((option) => option.value === selected) ? selected : '';
}

function setOwnerMode() {
  document.querySelectorAll('.owner-only').forEach((element) => { element.hidden = !config; });
  $('#connect-button').hidden = !!config;
  $('#disconnect-button').hidden = !hasSavedConnection;
}

function render() {
  if (!data) return;
  const topicFilter = $('#topic-filter');
  const typeFilter = $('#type-filter');
  const tagFilter = $('#tag-filter');
  fillSelect(topicFilter, data.topics.map((topic) => [topic, topic]), 'All topics', topicFilter.value);
  fillSelect(typeFilter, Object.entries(TYPES), 'All types', typeFilter.value);
  const tags = [...new Set(data.links.flatMap((link) => link.tags))].sort((a, b) => a.localeCompare(b));
  fillSelect(tagFilter, tags.map((tag) => [tag, tag]), 'All tags', tagFilter.value);
  const query = $('#search').value.trim().toLowerCase();
  const filtered = data.links.filter((link) =>
    (!topicFilter.value || link.topic === topicFilter.value) &&
    (!typeFilter.value || link.type === typeFilter.value) &&
    (!tagFilter.value || link.tags.includes(tagFilter.value)) &&
    (!query || [link.title, link.url, link.topic, ...link.tags].some((value) => value.toLowerCase().includes(query)))
  );
  $('#result-count').textContent = `${filtered.length} of ${data.links.length} resources`;
  $('#clear-filters').hidden = !(query || topicFilter.value || typeFilter.value || tagFilter.value);
  const groups = $('#topic-groups');
  groups.replaceChildren();
  const message = $('#library-message');
  message.replaceChildren();
  if (!data.links.length) {
    const empty = node('div', 'empty-state');
    empty.append(node('span', 'empty-icon', '✳'), node('h3', '', 'A clean slate, full of potential.'), node('p', '', config ? 'Add your first resource or bring a whole batch of links.' : 'Your collection starts here. Connect as the owner to add your first resource.'));
    message.append(empty);
    return;
  }
  if (!filtered.length) {
    const empty = node('div', 'empty-state');
    empty.append(node('span', 'empty-icon', '⌕'), node('h3', '', 'Nothing found this time.'), node('p', '', 'Try another search or clear your filters.'));
    message.append(empty);
    return;
  }
  for (const topic of data.topics) {
    const links = filtered.filter((link) => link.topic === topic);
    if (!links.length) continue;
    const section = node('section', 'topic-section');
    const heading = node('div', 'topic-heading');
    const title = node('h3', '', topic);
    title.append(node('span', 'topic-count', String(links.length).padStart(2, '0')));
    heading.append(title, node('span', 'topic-line'));
    const list = node('div', 'resource-grid');
    for (const link of links) list.append(resourceCard(link));
    section.append(heading, list);
    groups.append(section);
  }
}

function resourceCard(link) {
  const card = node('article', 'resource-card');
  const top = node('div', 'card-top');
  top.append(node('span', 'type-badge', TYPES[link.type]));
  const arrow = node('span', 'card-arrow', '↗');
  arrow.setAttribute('aria-hidden', 'true');
  top.append(arrow);
  const title = node('a', 'card-title', link.title);
  title.href = link.url;
  title.target = '_blank';
  title.rel = 'noopener noreferrer';
  const host = node('p', 'card-host', parseUrl(link.url).hostname.replace(/^www\./, ''));
  const bottom = node('div', 'card-bottom');
  const tagList = node('div', 'tag-list');
  for (const tag of link.tags) tagList.append(node('span', 'tag', `#${tag}`));
  bottom.append(tagList);
  if (config) {
    const actions = node('div', 'card-actions');
    const edit = node('button', 'text-button', 'Edit');
    edit.type = 'button'; edit.setAttribute('aria-label', `Edit ${link.title}`);
    edit.addEventListener('click', () => openResource(link));
    const remove = node('button', 'text-button delete-button', 'Delete');
    remove.type = 'button'; remove.setAttribute('aria-label', `Delete ${link.title}`);
    remove.addEventListener('click', () => deleteResource(link));
    actions.append(edit, remove);
    bottom.append(actions);
  }
  card.append(top, title, host, bottom);
  return card;
}

function formError(form, error) {
  form.querySelector('.form-error').textContent = error.message;
}

async function submitForm(form, action) {
  if (saving) return;
  saving = true;
  const submit = form.querySelector('[type=submit]');
  submit.disabled = true;
  form.querySelector('.form-error').textContent = '';
  try { await action(); } catch (error) { formError(form, error); }
  finally { saving = false; submit.disabled = false; }
}

function closeDialog(dialog) {
  if (!saving) dialog.close();
}

document.querySelectorAll('[data-close]').forEach((button) => {
  button.addEventListener('click', () => closeDialog(button.closest('dialog')));
});
document.querySelectorAll('dialog').forEach((dialog) => {
  dialog.addEventListener('cancel', (event) => { if (saving) event.preventDefault(); });
});
['#search', '#topic-filter', '#type-filter', '#tag-filter'].forEach((selector) => $(selector).addEventListener('input', render));
$('#clear-filters').addEventListener('click', () => {
  ['#search', '#topic-filter', '#type-filter', '#tag-filter'].forEach((selector) => { $(selector).value = ''; });
  render();
});

$('#connect-button').addEventListener('click', () => {
  if (!data) return notify('Load the library successfully before connecting.');
  $('#connect-form .form-error').textContent = '';
  $('#connect-dialog').showModal();
});

$('#connect-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  submitForm(form, async () => {
    const fields = new FormData(form);
    const next = Object.fromEntries(['owner', 'repo', 'branch', 'token'].map((key) => [key, String(fields.get(key)).trim()]));
    const remote = await verifyConnection(next);
    try { localStorage.setItem(storageKey, JSON.stringify(next)); }
    catch { throw new Error('Could not save your connection in this browser. Check storage permissions.'); }
    config = next;
    hasSavedConnection = true;
    data = remote.data;
    form.reset();
    $('#connect-dialog').close();
    setOwnerMode(); render();
    notify('Connected. GitHub will confirm token write permission on your first save.');
  });
});

$('#disconnect-button').addEventListener('click', () => {
  if (!confirm('Forget your GitHub token on this device?')) return;
  try { localStorage.removeItem(storageKey); }
  catch { return notify('Could not remove the token. Check your browser storage settings.'); }
  config = null;
  hasSavedConnection = false;
  setOwnerMode(); render();
  notify('Token forgotten on this device.');
});

function updateTopicInput() {
  const isNew = $('#resource-topic').value === newTopicValue;
  $('#new-topic-wrap').hidden = !isNew;
  $('#new-topic').required = isNew;
}
$('#resource-topic').addEventListener('change', updateTopicInput);

function openResource(link = null) {
  editing = link ? structuredClone(link) : null;
  const form = $('#resource-form');
  form.reset();
  form.querySelector('.form-error').textContent = '';
  $('#resource-heading').replaceChildren(document.createTextNode(link ? 'Edit resource' : 'Add a resource'), node('span', 'heading-dot', '.'));
  fillSelect($('#resource-type'), Object.entries(TYPES), 'Select a type', link?.type ?? 'blog');
  fillSelect($('#resource-topic'), [...data.topics.map((topic) => [topic, topic]), [newTopicValue, '+ Add a new topic']], 'Select a topic', link?.topic ?? '');
  if (link) {
    $('#resource-url').value = link.url;
    $('#resource-title').value = link.title;
    $('#resource-tags').value = link.tags.join(', ');
  }
  updateTopicInput();
  $('#resource-dialog').showModal();
}

$('#add-button').addEventListener('click', () => openResource());
$('#resource-url').addEventListener('change', (event) => {
  if (editing) return;
  try {
    const url = event.target.value;
    parseUrl(url);
    if (!$('#resource-title').value.trim()) $('#resource-title').value = titleFromUrl(url);
    $('#resource-type').value = guessType(url);
  } catch { /* The form reports invalid URLs on submit. */ }
});

$('#resource-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  submitForm(form, async () => {
    const fields = new FormData(form);
    const input = {
      url: String(fields.get('url')), title: String(fields.get('title')), type: String(fields.get('type')),
      topic: fields.get('topic') === newTopicValue ? String(fields.get('newTopic')).trim() : String(fields.get('topic')),
      tags: String(fields.get('tags'))
    };
    const original = editing;
    const { data: updated } = await commitChange(config, (latest) => {
      const current = original ? assertUnchanged(latest, original) : null;
      const resource = prepareResource(input, latest, current);
      if (!latest.topics.includes(resource.topic)) latest.topics.push(resource.topic);
      if (current) latest.links[latest.links.findIndex((link) => link.id === current.id)] = resource;
      else latest.links.unshift(resource);
      return {};
    }, original ? 'Update resource' : 'Add resource');
    data = updated;
    $('#resource-dialog').close();
    render(); notify(original ? 'Resource updated.' : 'Resource added.');
  });
});

$('#bulk-button').addEventListener('click', () => {
  const form = $('#bulk-form');
  form.reset(); form.querySelector('.form-error').textContent = '';
  fillSelect($('#bulk-topic'), data.topics.map((topic) => [topic, topic]), 'Select a topic');
  $('#bulk-dialog').showModal();
});
$('#bulk-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  submitForm(form, async () => {
    const fields = new FormData(form);
    const text = String(fields.get('urls'));
    const topic = String(fields.get('topic'));
    const { data: updated, result } = await commitChange(config, (latest) => {
      const batch = prepareBulk(text, topic, latest);
      latest.links.unshift(...batch.links);
      return { added: batch.links.length, skipped: batch.skipped, noChange: !batch.links.length };
    }, 'Import resources');
    data = updated;
    $('#bulk-dialog').close();
    render(); notify(`Imported ${result.added}; skipped ${result.skipped} invalid or duplicate links.`);
  });
});

async function deleteResource(link) {
  if (saving || !confirm(`Delete "${link.title}"?`)) return;
  saving = true;
  try {
    const { data: updated } = await commitChange(config, (latest) => {
      assertUnchanged(latest, link);
      latest.links = latest.links.filter((item) => item.id !== link.id);
      return {};
    }, 'Delete resource');
    data = updated;
    render(); notify('Resource deleted.');
  } catch (error) { notify(error.message); }
  finally { saving = false; }
}

async function init() {
  try {
    const response = await fetch('./links.json', { cache: 'no-store' });
    if (!response.ok) throw new Error(`Could not load links.json (${response.status}).`);
    data = validateData(await response.json());
    let saved = null;
    try { saved = localStorage.getItem(storageKey); }
    catch { notify('Browser storage is unavailable. Browsing works, but owner access cannot be saved.'); }
    if (saved) {
      hasSavedConnection = true;
      try {
        const stored = JSON.parse(saved);
        const remote = await readRemote(stored);
        config = stored;
        data = remote.data;
      } catch (error) {
        notify(`Could not reconnect: ${error.message} Your saved token was not removed.`);
      }
    }
    setOwnerMode(); render();
  } catch (error) {
    $('#result-count').textContent = 'Library unavailable';
    $('#library-message').append(node('p', 'load-error', `Could not load the library: ${error.message}`));
  }
}
init();
