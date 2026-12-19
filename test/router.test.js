'use strict';
const { EventEmitter } = require('node:events');
const { execFileSync } = require('node:child_process');
const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');
const assert = require('node:assert/strict');
const test = require('node:test');
const { generate, parseBing, parseGoogle, buildMessages, extractText, sanitizeOutput, detectViolations } = require('../server');

test('RSS parsers retain source names and clean titles', () => {
  const item = '<item><title>News & Tools - Publisher</title><link>https://example.com/story</link><source>Publisher</source><News:Source>Publisher</News:Source></item>';
  assert.equal(parseBing(item)[0].title, 'News & Tools - Publisher');
  assert.equal(parseBing(item)[0].source, 'Publisher');
  assert.equal(parseGoogle(item)[0].title, 'News & Tools');
});

test('extractText ignores markup and retains paragraph text', () => {
  const text = 'This fixture contains a paragraph long enough to be extracted from the article.';
  assert.equal(extractText(`<article><p>${text}</p></article>`), text);
});

test('extension prompt includes current article and restricts new facts', () => {
  const [system, user] = buildMessages({ mode: 'extend', topic: 'News', article: 'Current draft' });
  assert.match(system.content, /Fakta, angka, tanggal, dan nama hanya dari BAHAN/);
  assert.match(system.content, /hanya subjudul dan paragraf tambahan/);
  assert.match(user.content, /ARTIKEL SAAT INI:\nCurrent draft/);
});

test('auth limiter denies the eleventh request from one IP', () => {
  execFileSync(process.execPath, ['-e', `
    const assert = require('node:assert/strict');
    const { route } = require('./server');
    async function check() {
      for (let i = 0; i < 11; i++) {
        let status;
        await route({ url: '/api/search', method: 'POST', socket: { remoteAddress: '127.0.0.1' }, headers: {} }, {
          setHeader() {}, writeHead(code) { status = code; }, end() {},
        });
        assert.equal(status, i < 10 ? 401 : 429);
      }
    }
    check().catch((error) => { console.error(error); process.exitCode = 1; });
  `], { env: { ...process.env, APP_PASSWORD: 'fixture' } });
});

const bad = 'Menurut Kompas Tekno, CEO PT Biznet Gio Nusantara Dondy Bappedyanto menyatakan ransomware menyerang beberapa layanan.\nSumber yang tersedia belum merinci data apa yang mungkin hilang.';
const citations = '\n[S1] https://example.com/a\n## Sumber\n[Liputan](https://example.com/b)';

test('material removes publisher names, URLs and legacy citations without removing the supplied facts', () => {
  const input = { topic: 'Insiden', sources: [{ source: 'Media Khusus', url: 'https://kabar.example/x', date: '2026-12-17', title: 'Kompas.com - Gangguan layanan - MEDIA KHUSUS', snippet: 'Server pulih [S1]. kabar.example https://kabar.example/x' }] };
  const [system, user] = buildMessages(input);
  assert.match(system.content, /Kronologi maksimal 20%/);
  assert.match(buildMessages({ ...input, angle: 'berita' })[0].content, /dengan jernih dan berurutan/);
  assert.doesNotMatch(system.content, /Sebut nama media saat|## Sumber|informasinya belum tersedia/);
  assert.match(user.content, /\[Bahan 1\] \(2026-12-17\)\nIsi: Gangguan layanan\nServer pulih/);
  assert.doesNotMatch(user.content, /kompas|media khusus|kabar\.example|https?:|\[S\d+\]/i);
  assert.match(user.content.split('\n').at(-1), /^Ingat aturan 1, 3, dan 6:/);
});

test('sanitizer removes references and detector reports source language', () => {
  assert.equal(sanitizeOutput(bad + citations + '\n## Langkah\nCek server [panduan](https://example.com/c) sekarang.'), bad + '\n\n## Langkah\nCek server  sekarang.');
  assert.deepEqual(detectViolations(bad + citations, ['kompas tekno']), ['kompas tekno', 'sumber yang tersedia', 'Menurut Kompas', 'URL']);
});

for (const scenario of ['clean', 'persistent', 'short', 'after extension']) {
  test(`enforcement performs exactly one rewrite: ${scenario}`, async () => {
    const long = 'Periksa status server kamu sebelum menjalankan pemulihan. '.repeat(30).trim();
    const first = scenario === 'after extension' ? 'Periksa server kamu.' : long + '\n' + bad + citations;
    const rewrite = scenario === 'short' ? 'Cek server.' : scenario === 'persistent' ? long + '\n' + bad + citations : long + citations;
    const drafts = scenario === 'after extension' ? [first, bad + citations, rewrite] : [first, rewrite];
    const res = new EventEmitter();
    let output = '';
    res.writeHead = (code) => assert.equal(code, 200);
    res.write = (chunk) => { output += chunk; };
    res.end = () => {};
    const requests = [];
    await generate(res, { model: 'fixture', topic: 'Insiden', words: 200, enforce: true, autoExtend: scenario === 'after extension' }, async (_url, options) => {
      requests.push(JSON.parse(options.body));
      return new Response(delta(drafts[requests.length - 1]) + 'data: [DONE]\n\n', { headers: { 'Content-Type': 'text/event-stream' } });
    });
    assert.equal(requests.length, drafts.length);
    assert.match(requests.at(-1).messages[1].content, /Tulis ulang artikel utuh.*Menurut Kompas/);
    assert.equal((output.match(/Merapikan \(hapus sebutan sumber\)/g) || []).length, 1);
    const [, json] = output.match(/event: article\ndata: (.+)/);
    const final = JSON.parse(json);
    assert.doesNotMatch(final.article, /https?:|\[S\d+\]|## Sumber/);
    if (scenario === 'short' || scenario === 'persistent') {
      assert.ok(final.violations.includes('Menurut Kompas'));
      assert.equal(final.article, sanitizeOutput(first));
    } else {
      assert.deepEqual(final.violations, []);
      assert.equal(final.article, long);
    }
    assert.equal(Boolean(final.warning), scenario === 'short');
  });
}

const ui = readFileSync(new URL('../public/index.html', require('node:url').pathToFileURL(__filename)), 'utf8');
const writeCode = ui.slice(ui.indexOf('function updateStreamView('), ui.indexOf('async function guarded('));
const { splitArticle, formatArticle, countBodyWords } = require('../server');
const delta = (content) => `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`;

test('legacy draft keeps title and body, moving META to final EXCERPT', () => {
  const draft = '# Judul lama\r\nMETA: Ringkasan lama\r\n\r\n## Langkah\r\nUji ulang.';
  const expected = '# Judul lama\n\n## Langkah\nUji ulang.\n\nEXCERPT: Ringkasan lama';
  assert.equal(formatArticle(splitArticle(draft)), expected);
  assert.equal(formatArticle(splitArticle(expected)), expected);
  assert.equal(countBodyWords(splitArticle(expected).body), 3);
});

test('stream follows the active pane only when near the bottom', () => {
  const ctx = { $: () => ctx.pane, isPreviewActive: () => true };
  ctx.pane = { scrollHeight: 300, clientHeight: 100, scrollTop: 160 };
  runInNewContext(writeCode + '\nupdateStreamView(() => { $("#preview").scrollHeight = 400; });', ctx);
  assert.equal(ctx.pane.scrollTop, 400);
  ctx.pane.scrollTop = 259;
  runInNewContext(writeCode + '\nupdateStreamView(() => { $("#preview").scrollHeight = 500; });', ctx);
  assert.equal(ctx.pane.scrollTop, 259);
});

for (const scenario of ['extend', 'rewrite']) {
  test(`structured mock router: ${scenario}`, async () => {
    const res = new EventEmitter();
    let output = '';
    res.writeHead = (code) => assert.equal(code, 200);
    res.write = (chunk) => { output += chunk; };
    res.end = () => {};
    const requests = [];
    const body = 'Periksa '.repeat(189).trim();
    const old = '# Judul lama\nMETA: Ringkasan lama\n\nIsi lama.';
    const drafts = scenario === 'extend'
      ? ['## Langkah\nIsi tambahan. [S1]\n\nEXCERPT: Abaikan.']
      : ['# Judul\n\nMenurut Kompas, periksa.\n\nEXCERPT: Ringkasan.', '# Banyak kata di judul\n\n' + body + '\n\nEXCERPT: Kata tambahan tidak dihitung.'];
    await generate(res, {
      model: 'fixture', topic: 'Topik', words: 200, enforce: true, articleFormat: 'excerpt',
      ...(scenario === 'extend' ? { mode: 'extend', article: old } : {}),
    }, async (_url, options) => {
      requests.push(JSON.parse(options.body));
      return new Response(delta(drafts[requests.length - 1]) + 'data: [DONE]\n\n', { headers: { 'Content-Type': 'text/event-stream' } });
    });
    assert.equal(requests.length, drafts.length);
    const final = JSON.parse(output.match(/event: article\ndata: (.+)/)[1]);
    if (scenario === 'extend') {
      assert.equal(final.article, '# Judul lama\n\nIsi lama.\n\n## Langkah\nIsi tambahan.\n\nEXCERPT: Ringkasan lama');
    } else {
      assert.match(requests[1].messages[0].content, /EXCERPT/);
      assert.equal(final.article, drafts[0]);
      assert.match(final.warning, /95%/);
    }
  });
}
for (const [name, frames, output, error] of [
  ['normal', [delta('Artikel')], 'Artikel'],
  ['legacy META on line two', [delta('# Judul\nME'), delta('TA: Ringkasan\n\nIsi.')], '# Judul\n\nIsi.\n\nEXCERPT: Ringkasan'],
  ['EXCERPT between body sections', [delta('# Judul\n\nAwal.\nEXCERPT: Ringkasan\n'), delta('## Lanjutan\nAkhir.')], '# Judul\n\nAwal.\n## Lanjutan\nAkhir.\n\nEXCERPT: Ringkasan'],
  ['mixed and split think tags', [delta('A<TH'), delta('INK>hidden</th'), delta('ink>B<think>hidden')], 'AB'],
  ['think only', [delta('<think>hidden</think>')], '', /tidak menghasilkan teks/],
  ['empty', [], '', /tidak menghasilkan teks/],
  ['error event', ['event: error\ndata: {"error":{"message":"Router fixture error"}}\n\n'], '', /Router fixture error/],
]) {
  test(`UI handles ${name} stream`, async () => {
    const fields = { out: { value: '' }, topic: { value: 'test' }, model: { value: 'mock' }, useSearch: { checked: false }, lang: {}, tone: {}, angle: {}, words: {}, notes: { value: '' } };
    const payload = Buffer.from(frames.join(''));
    const body = new ReadableStream({ start(controller) {
      for (let i = 0; i < payload.length; i += 7) controller.enqueue(payload.subarray(i, i + 7));
      controller.close();
    } });
    const result = runInNewContext(writeCode + '\nwrite();', {
      $: (selector) => fields[selector.slice(1)], state: { ctrl: new AbortController() }, localStorage: { setItem() {} },
      countWords() {}, saveDraftSoon() {}, status() {}, isPreviewActive: () => false,
      AbortController, TextDecoder, sanitizeOutput, splitArticle, formatArticle,
      api: async () => new Response(body, { headers: { 'Content-Type': 'text/event-stream' } }),
    });
    if (error) await assert.rejects(result, error);
    else await result;
    assert.equal(fields.out.value, output);
  });
}

for (const extend of [false, true]) {
  test(`Stop during ${extend ? 'extend' : 'generate'} restores draft and never saves live output`, async () => {
    const original = '# Original\n\nPrior draft.\n\nEXCERPT: Summary';
    const fields = { out: { value: original }, topic: { value: 'test' }, model: { value: 'mock' }, useSearch: { checked: false }, notes: { value: '' } };
    const saved = new Map();
    let timer, pagehide, seen, endRead;
    const live = new Promise((resolve) => { seen = resolve; });
    const state = {};
    const $ = (selector) => fields[selector.slice(1)] ??= {};
    const guardedCode = ui.slice(ui.indexOf('async function guarded('), ui.indexOf("$('#btnSearch').onclick"));
    const draftCode = ui.slice(ui.indexOf('const draftFields'), ui.indexOf('\ntry {\n  const draft = JSON.parse'));
    const run = runInNewContext(writeCode + guardedCode + draftCode + '\nsaveDraftSoon(); register(saveDraft); guarded(() => write(extend));', {
      $, state, extend, document: {}, localStorage: { setItem: (key, value) => saved.set(key, value) },
      register: (save) => { pagehide = save; }, setTimeout: (fn) => { timer = fn; }, clearTimeout() {},
      countWords() { if (fields.out.value.includes('Live fragment')) seen(); },
      status() {}, busy() {}, updateSourceCount() {}, syncTopbar() {}, isPreviewActive: () => false,
      AbortController, TextDecoder, sanitizeOutput, splitArticle, formatArticle,
      api: async () => new Response(new ReadableStream({
        start(controller) {
          controller.enqueue(Buffer.from(delta('Live fragment')));
          endRead = () => controller.close();
        },
      }), { headers: { 'Content-Type': 'text/event-stream' } }),
    });
    await live;
    assert.match(fields.out.value, /Live fragment/);
    assert.equal(fields.out.value.includes('Prior draft.'), extend);
    const persisted = () => JSON.parse(saved.get('artikel-ai-draft')).out;
    timer();
    assert.equal(persisted(), original);
    saved.delete('artikel-ai-draft');
    state.ctrl.abort();
    pagehide();
    assert.equal(persisted(), original);
    endRead();
    await run;
    assert.equal(fields.out.value, original);
    timer();
    assert.equal(persisted(), original);
  });
}

for (const [name, status, payload, expected] of [
  ['normal', 200, 'data: {"choices":[{"delta":{"content":"Article"}}]}\n\ndata: [DONE]\n\n', 200],
  ['error', 503, 'Unavailable', 502],
  ['empty', 200, null, 200],
  ['SSE error event', 200, 'event: error\ndata: {"error":"Router unavailable"}\n\n', 200],
  ['think-only', 200, 'data: {"choices":[{"delta":{"content":"<think>Draft</think>"}}]}\n\ndata: [DONE]\n\n', 200],
]) {
  test(`generate preserves ${name} router behavior`, async () => {
    const res = new EventEmitter();
    const chunks = [];
    res.writeHead = (code, headers) => { res.statusCode = code; res.headers = headers; };
    res.write = (chunk) => chunks.push(Buffer.from(chunk));
    res.end = (chunk) => { if (chunk !== undefined) res.write(chunk); res.ended = true; };
    let calls = 0;
    await generate(res, { model: 'fixture', topic: 'Test topic' }, async (_url, options) => {
      calls++;
      assert.equal(JSON.parse(options.body).stream, true);
      return new Response(payload, { status, headers: { 'Content-Type': 'text/event-stream' } });
    });
    assert.equal(calls, 1);
    assert.equal(res.statusCode, expected);
    assert.equal(res.ended, true);
    const output = Buffer.concat(chunks).toString('utf8');
    if (expected === 200) {
      assert.match(res.headers['Content-Type'], /^text\/event-stream/);
      assert.equal(output, payload || '');
    } else {
      assert.deepEqual(JSON.parse(output), { error: 'Router 503: Unavailable' });
    }
  });
}
