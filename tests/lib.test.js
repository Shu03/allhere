import test from 'node:test';
import assert from 'node:assert/strict';
import { guessType, titleFromUrl, urlKey, prepareBulk, prepareResource, validateData, commitChange, assertUnchanged } from '../lib.js';

function library() {
  return { version: 1, topics: ['JavaScript'], links: [] };
}
const sample = { url: 'https://example.com/guide', title: 'Guide', type: 'blog', topic: 'JavaScript', tags: 'JS, js, basics' };

test('URL guesses and duplicate keys preserve meaningful query parameters', () => {
  assert.equal(guessType('https://github.com/x/y'), 'repo');
  assert.equal(guessType('https://notgithub.com/x'), 'blog');
  assert.equal(guessType('https://leetcode.com/problems/two-sum/'), 'dsa');
  assert.equal(titleFromUrl('https://example.com/a%20guide'), 'a guide');
  assert.equal(urlKey('https://www.example.com/Guide/'), urlKey('https://example.com/guide'));
  assert.notEqual(urlKey('https://youtube.com/watch?v=one'), urlKey('https://youtube.com/watch?v=two'));
});

test('resources validate schemes, duplicates and tags', () => {
  const data = library();
  const item = prepareResource(sample, data);
  assert.deepEqual(item.tags, ['js', 'basics']);
  data.links.push(item);
  assert.throws(() => prepareResource({ ...sample, url: 'https://www.example.com/guide/' }, data), /already/);
  assert.throws(() => prepareResource({ ...sample, url: 'javascript:alert(1)' }, data), /http/);
  assert.equal(prepareResource(sample, data, item).id, item.id);
});

test('bulk import skips comments, invalid and duplicate links', () => {
  const data = library();
  data.links.push(prepareResource(sample, data));
  const batch = prepareBulk('# comment https://example.com/ignore\nhttps://www.example.com/guide/ bad https://github.com/a/b\nhttps://github.com/a/b', 'JavaScript', data, () => 'new-id');
  assert.equal(batch.links.length, 1);
  assert.equal(batch.skipped, 3);
  assert.equal(batch.links[0].type, 'repo');
});

test('rejects malformed or duplicate stored resources before writing', () => {
  const data = library();
  data.links.push(prepareResource(sample, data));
  assert.equal(validateData(data), data);
  assert.throws(() => validateData({ ...data, links: [data.links[0], { ...data.links[0], id: 'different' }] }), /duplicate/);
  assert.throws(() => validateData({ version: 2, topics: [], links: [] }), /unsupported/);
});

test('refuses to overwrite a resource changed on another device', () => {
  const data = library();
  const original = prepareResource(sample, data);
  data.links.push({ ...original, title: 'Other edit' });
  assert.throws(() => assertUnchanged(data, original), /edited elsewhere/);
  data.links = [];
  assert.throws(() => assertUnchanged(data, original), /deleted elsewhere/);
});

test('retries a SHA conflict with latest data without losing another device’s addition', async (t) => {
  const initial = library();
  const other = prepareResource({ ...sample, url: 'https://example.com/other' }, initial);
  const later = { ...library(), links: [other] };
  let reads = 0;
  let writes = 0;
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  globalThis.fetch = async (_url, options) => {
    if (options.method !== 'PUT') {
      const current = reads++ === 0 ? initial : later;
      return Response.json({ encoding: 'base64', content: Buffer.from(JSON.stringify(current)).toString('base64'), sha: `sha-${reads}` });
    }
    writes++;
    if (writes === 1) return Response.json({ message: 'Conflict' }, { status: 409 });
    const body = JSON.parse(options.body);
    assert.equal(body.sha, 'sha-2');
    const saved = JSON.parse(Buffer.from(body.content, 'base64').toString('utf8'));
    assert.deepEqual(saved.links.map((link) => link.url).sort(), ['https://example.com/guide', 'https://example.com/other']);
    return Response.json({ content: {} });
  };
  const config = { owner: 'me', repo: 'allhere', branch: 'main', token: 'test-token' };
  const result = await commitChange(config, (data) => {
    data.links.push(prepareResource(sample, data));
    return {};
  }, 'Add resource');
  assert.equal(writes, 2);
  assert.equal(result.data.links.length, 2);
});

test('reports permission failures without retrying as conflicts', async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  globalThis.fetch = async () => Response.json({ message: 'Forbidden' }, { status: 403 });
  await assert.rejects(commitChange({ owner: 'me', repo: 'allhere', branch: 'main', token: 'test-token' }, () => ({}), 'Add'), /denied access/);
});
