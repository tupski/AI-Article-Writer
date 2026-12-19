'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');
const { editorial, buildMessages } = require('../server');

async function request(input, content) {
  const res = new EventEmitter();
  res.writeHead = (status) => { res.status = status; };
  res.end = (data) => { res.data = JSON.parse(data); };
  let payload;
  await editorial(res, { model: 'mock', ...input }, async (_url, options) => {
    payload = JSON.parse(options.body);
    return new Response(JSON.stringify({ choices: [{ message: { content } }] }));
  });
  return { status: res.status, data: res.data, payload };
}

test('editorial outline uses selected model and brand voice', async () => {
  const result = await request({ action: 'outline', topic: 'Storage', brandVoice: 'Concrete examples' }, '## Start here');
  assert.equal(result.status, 200);
  assert.deepEqual(result.data, { text: '## Start here' });
  assert.equal(result.payload.model, 'mock');
  assert.equal(result.payload.stream, false);
  assert.match(result.payload.messages[1].content, /Concrete examples/);
});

test('generation forwards edited outline and brand voice', () => {
  const messages = buildMessages({ topic: 'Storage', outline: '## Edited section', brandVoice: 'Concrete examples' });
  assert.match(messages[1].content, /## Edited section/);
  assert.match(messages[1].content, /Concrete examples/);
});

test('editorial titles return distinct choices', async () => {
  const result = await request({ action: 'titles', article: '# Original' }, '1. First\n2. Second\n3. Third');
  assert.equal(result.status, 200);
  assert.deepEqual(result.data, { titles: ['First', 'Second', 'Third'] });
});

test('revision request rejects a multi-paragraph response and missing input', async () => {
  assert.equal((await request({ action: 'revise', paragraph: 'Original.' }, 'First.\n\nSecond.')).status, 502);
  const missing = await request({ action: 'revise' }, 'Unused');
  assert.equal(missing.status, 400);
  assert.equal(missing.payload, undefined);
});

test('browser revision preserves the exact prefix and suffix', async () => {
  const html = readFileSync(require.resolve('../public/index.html'), 'utf8');
  const code = html.slice(html.indexOf('function paragraphAt('), html.indexOf("editorialButton('saveVersion'"));
  const original = '# Title\n\nEarlier paragraph.\n\nOriginal paragraph.\nWith another line.\n\nLater paragraph.\n\nEXCERPT: Keep this';
  const out = { value: original, selectionStart: original.indexOf('Original'), selectionEnd: original.indexOf('Original') };
  const fields = { '#reviseParagraph': {}, '#revisionNotes': { value: 'Shorter' } };
  runInNewContext(code, {
    $: (selector) => fields[selector], out, guarded: (fn) => fn(),
    requestEditorial: async (action, data) => {
      assert.equal(action, 'revise');
      assert.equal(data.paragraph, 'Original paragraph.\nWith another line.');
      return { text: 'Updated.' };
    },
    changeArticle: (markdown) => { out.value = markdown; },
  });
  await fields['#reviseParagraph'].onclick();
  assert.equal(out.value, original.replace('Original paragraph.\nWith another line.', 'Updated.'));
});
