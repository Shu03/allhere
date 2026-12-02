export const TYPES = {
  blog: 'Blog',
  repo: 'GitHub repo',
  'ai-repo': 'AI repo',
  docs: 'Docs',
  video: 'Video',
  course: 'Course',
  dsa: 'DSA problem',
  'system-design': 'System design'
};

export function parseUrl(value) {
  let url;
  try { url = new URL(value.trim()); } catch { throw new Error('Enter a valid http or https URL.'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('Enter an http or https URL without credentials.');
  }
  return url;
}

export function urlKey(value) {
  const url = parseUrl(value);
  url.hostname = url.hostname.replace(/^www\./i, '');
  url.pathname = url.pathname.replace(/\/+$/, '') || '/';
  return url.href.toLowerCase();
}

export function guessType(value) {
  const host = parseUrl(value).hostname.toLowerCase().replace(/^www\./, '');
  const matches = (domains) => domains.some((domain) => host === domain || host.endsWith(`.${domain}`));
  if (matches(['github.com', 'gitlab.com'])) return 'repo';
  if (matches(['leetcode.com', 'codeforces.com', 'hackerrank.com', 'neetcode.io', 'geeksforgeeks.org'])) return 'dsa';
  if (matches(['youtube.com', 'youtu.be', 'vimeo.com'])) return 'video';
  if (matches(['coursera.org', 'udemy.com', 'edx.org', 'frontendmasters.com'])) return 'course';
  if (host.startsWith('docs.') || matches(['developer.mozilla.org', 'devdocs.io'])) return 'docs';
  return 'blog';
}

export function titleFromUrl(value) {
  const url = parseUrl(value);
  const segment = url.pathname.replace(/\/+$/, '').split('/').pop();
  if (!segment) return url.hostname.replace(/^www\./, '');
  let title = segment;
  try { title = decodeURIComponent(segment); } catch { /* Keep the encoded path if it isn't valid UTF-8. */ }
  return title.replace(/[-_]+/g, ' ');
}

export function cleanTags(value) {
  return [...new Set(value.split(',').map((tag) => tag.trim().toLowerCase()).filter(Boolean))];
}

export function validateData(data) {
  if (!data || data.version !== 1 || !Array.isArray(data.topics) || !Array.isArray(data.links)) {
    throw new Error('links.json has an invalid format or unsupported version.');
  }
  if (data.topics.some((topic) => typeof topic !== 'string' || !topic.trim()) ||
      new Set(data.topics).size !== data.topics.length) {
    throw new Error('links.json contains invalid or duplicate topics.');
  }
  const ids = new Set();
  const urls = new Set();
  for (const link of data.links) {
    if (!link || typeof link.id !== 'string' || !link.id || ids.has(link.id) ||
        typeof link.url !== 'string' || typeof link.title !== 'string' || !link.title.trim() ||
        !Object.hasOwn(TYPES, link.type) || !data.topics.includes(link.topic) ||
        !Array.isArray(link.tags) || link.tags.some((tag) => typeof tag !== 'string') ||
        typeof link.addedAt !== 'string' || !Number.isFinite(Date.parse(link.addedAt))) {
      throw new Error('links.json contains an invalid resource. Fix the file before editing.');
    }
    let key;
    try { key = urlKey(link.url); } catch { throw new Error('links.json contains an invalid URL.'); }
    if (urls.has(key)) throw new Error('links.json contains duplicate URLs. Fix the file before editing.');
    ids.add(link.id);
    urls.add(key);
  }
  return data;
}

export function prepareResource(input, data, existing = null) {
  const url = parseUrl(input.url).href;
  const title = input.title.trim();
  if (!title) throw new Error('Enter a title.');
  if (!Object.hasOwn(TYPES, input.type)) throw new Error('Select a valid resource type.');
  const topic = input.topic.trim();
  if (!topic || topic.length > 80) throw new Error('Enter a topic of at most 80 characters.');
  if (data.links.some((link) => link.id !== existing?.id && urlKey(link.url) === urlKey(url))) {
    throw new Error('This link is already in your library.');
  }
  return {
    id: existing?.id ?? crypto.randomUUID(), url, title, type: input.type, topic,
    tags: cleanTags(input.tags), addedAt: existing?.addedAt ?? new Date().toISOString()
  };
}

export function prepareBulk(text, topic, data, makeId = () => crypto.randomUUID()) {
  if (!data.topics.includes(topic)) throw new Error('Select a valid topic.');
  const candidates = text.split(/\r?\n/).filter((line) => !line.trim().startsWith('#'))
    .flatMap((line) => line.trim().split(/\s+/).filter(Boolean));
  const seen = new Set(data.links.map((link) => urlKey(link.url)));
  const links = [];
  let skipped = 0;
  for (const candidate of candidates) {
    let url;
    try { url = parseUrl(candidate).href; } catch { skipped++; continue; }
    const key = urlKey(url);
    if (seen.has(key)) { skipped++; continue; }
    seen.add(key);
    links.push({ id: makeId(), url, title: titleFromUrl(url), type: guessType(url), topic, tags: [], addedAt: new Date().toISOString() });
  }
  return { links, skipped };
}

function headers(token) {
  return { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}`, 'X-GitHub-Api-Version': '2022-11-28' };
}

function repoUrl(config) {
  return `https://api.github.com/repos/${encodeURIComponent(config.owner)}/${encodeURIComponent(config.repo)}`;
}

async function request(url, options) {
  let response;
  try { response = await fetch(url, options); } catch { throw new Error('Network error. Check your connection and try again.'); }
  if (!response.ok) {
    if (response.status === 409 || response.status === 422) {
      const error = new Error('The repository changed or GitHub rejected the update.');
      error.status = response.status;
      throw error;
    }
    if (response.status === 401) throw new Error('GitHub rejected the token. Check it or create a new one.');
    if (response.status === 429 || response.headers.get('x-ratelimit-remaining') === '0') throw new Error('GitHub rate limit reached. Try again later.');
    if (response.status === 403) throw new Error('GitHub denied access. Check the token permissions and repository access.');
    if (response.status === 404) throw new Error('Repository, branch, or links.json not found, or the token cannot access it.');
    throw new Error(`GitHub request failed (${response.status}). Try again.`);
  }
  return response.json();
}

export async function verifyConnection(config) {
  if (!/^[\w.-]+$/.test(config.owner) || !/^[\w.-]+$/.test(config.repo) || !config.branch.trim() || !config.token.trim()) {
    throw new Error('Enter a valid owner, repository, branch, and token.');
  }
  const repo = await request(repoUrl(config), { headers: headers(config.token) });
  if (!repo.permissions?.push) throw new Error('This GitHub account does not have write access to the repository.');
  return readRemote(config);
}

export async function readRemote(config) {
  const path = `${repoUrl(config)}/contents/links.json?ref=${encodeURIComponent(config.branch)}`;
  const file = await request(path, { headers: headers(config.token), cache: 'no-store' });
  if (file.encoding !== 'base64' || typeof file.content !== 'string' || !file.sha) {
    throw new Error('GitHub did not return a readable links.json. Check the file size and format.');
  }
  let data;
  try {
    const bytes = Uint8Array.from(atob(file.content.replace(/\s/g, '')), (char) => char.charCodeAt(0));
    data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch { throw new Error('links.json is not valid UTF-8 JSON.'); }
  return { data: validateData(data), sha: file.sha };
}

export async function commitChange(config, apply, message) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const { data, sha } = await readRemote(config);
    const result = apply(data);
    if (result.noChange) return { data, result };
    validateData(data);
    const bytes = new TextEncoder().encode(`${JSON.stringify(data, null, 2)}\n`);
    let binary = '';
    for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
    try {
      await request(`${repoUrl(config)}/contents/links.json`, {
        method: 'PUT', headers: { ...headers(config.token), 'Content-Type': 'application/json' },
        body: JSON.stringify({ message, content: btoa(binary), sha, branch: config.branch })
      });
      return { data, result };
    } catch (error) {
      if (attempt === 0 && error.status === 409) continue;
      throw error;
    }
  }
}

export function assertUnchanged(data, original) {
  const current = data.links.find((link) => link.id === original.id);
  if (!current) throw new Error('This resource was deleted elsewhere. Refresh your library before trying again.');
  if (JSON.stringify(current) !== JSON.stringify(original)) {
    throw new Error('This resource was edited elsewhere. Your changes were not saved; reconnect to refresh it.');
  }
  return current;
}
