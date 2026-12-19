'use strict';
const { EventEmitter } = require('node:events');
const { Readable } = require('node:stream');
const assert = require('node:assert/strict');
const test = require('node:test');
const { extractOne } = require('../server');

const url = 'https://article.example/story';
const publicAnswer = { address: '93.184.216.34', family: 4 };
const privateAnswer = { address: '10.0.0.2', family: 4 };
const text = 'This fixture contains a paragraph long enough to be extracted from the article.';

function fixture(respond, calls) {
  return (target, options, callback) => {
    calls.push(target.href);
    assert.equal(options.agent, false);
    options.lookup(target.hostname, {}, (error, address, family) => {
      assert.ifError(error);
      assert.deepEqual({ address, family }, publicAnswer);
    });
    options.lookup(target.hostname, { all: true }, (error, answers) => {
      assert.ifError(error);
      assert.deepEqual(answers, [publicAnswer]);
    });
    const response = respond(target);
    const res = Readable.from(response.chunks || []);
    res.statusCode = response.statusCode || 200;
    res.headers = response.headers || { 'content-type': 'text/html; charset=utf-8' };
    queueMicrotask(() => callback(res));
    return new EventEmitter();
  };
}

test('connects using the validated address and preserves the URL hostname', async () => {
  const calls = [];
  let resolutions = 0;
  const result = await extractOne(url, {
    lookup: async (host, options) => {
      assert.equal(host, 'article.example');
      assert.deepEqual(options, { all: true });
      resolutions++;
      return [publicAnswer];
    },
    request: fixture(() => ({ chunks: [Buffer.from(`<article><p>${text}</p></article>`)] }), calls),
  });
  assert.deepEqual(result, { url, text });
  assert.equal(resolutions, 1);
  assert.deepEqual(calls, [url]);
});

test('rejects nonpublic, mixed, malformed and empty DNS answers before transport', async () => {
  for (const answers of [[], [privateAnswer], [publicAnswer, privateAnswer],
    [{ address: '::ffff:10.0.0.2', family: 6 }], [{ address: 'fc00::1', family: 6 }],
    [{ address: '93.184.216.34', family: 6 }]]) {
    const calls = [];
    assert.deepEqual(await extractOne(url, { lookup: async () => answers,
      request: fixture(() => ({}), calls) }), { url, text: '' });
    assert.deepEqual(calls, []);
  }
});

test('rejects nonpublic literals, credentials and unsupported protocols before DNS', async () => {
  for (const candidate of ['http://127.0.0.1/', 'http://[::1]/', 'https://user@article.example/', 'file:///article']) {
    let called = false;
    const unexpected = () => { called = true; };
    assert.deepEqual(await extractOne(candidate, { lookup: unexpected, request: unexpected }),
      { url: candidate, text: '' });
    assert.equal(called, false);
  }
});

test('checks redirect destinations before connecting', async () => {
  const calls = [];
  const hosts = [];
  const result = await extractOne(url, {
    lookup: async (host) => { hosts.push(host); return [host === 'article.example' ? publicAnswer : privateAnswer]; },
    request: fixture(() => ({ statusCode: 302, headers: { location: 'https://other.example/' } }), calls),
  });
  assert.deepEqual(result, { url, text: '' });
  assert.deepEqual(hosts, ['article.example', 'other.example']);
  assert.deepEqual(calls, [url]);
});

test('returns empty text for oversized HTML and non-HTML responses', async () => {
  for (const response of [{ chunks: [Buffer.alloc(1_500_001)] }, { headers: { 'content-type': 'text/plain' } }]) {
    assert.deepEqual(await extractOne(url, { lookup: async () => [publicAnswer],
      request: fixture(() => response, []) }), { url, text: '' });
  }
});
