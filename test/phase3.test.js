'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { readFileSync } = require('node:fs');
const { Readable } = require('node:stream');
const { runInNewContext } = require('node:vm');
const {
  phase3, analyzeKeywords, analyzeSerpData, manageSources, analyzeFacts, analyzeSeo, analyzeLinks, route,
} = require('../server');

async function request(input, deps = {}) {
  const res = new EventEmitter();
  res.writeHead = (status) => { res.status = status; };
  res.end = (data) => { res.data = JSON.parse(data); };
  await phase3(res, input, deps);
  return { status: res.status, data: res.data };
}

const article = [
  '# Cloud Backup untuk UMKM',
  '',
  'Cloud backup melindungi data usaha kecil dari kehilangan.',
  '',
  '## Kenapa penting',
  '',
  'Pemulihan cepat menjaga operasional tetap jalan.',
].join('\n');

test('keywords count terms from context and draft without inventing volume', () => {
  const result = analyzeKeywords({
    topic: 'cloud backup',
    notes: 'fokus pada pemulihan data',
    serpResults: [{ title: 'Panduan cloud backup', snippet: 'Cloud backup untuk usaha.' }],
    sources: [{ title: 'Cloud backup murah', snippet: 'Pemulihan data cepat.' }],
    article,
  });
  assert.equal(result.serpResultCount, 1);
  assert.equal(result.sourceCount, 1);
  assert.ok(result.terms.some((term) => term.term === 'cloud backup' && term.inTitle));
  assert.ok(result.terms.some((term) => term.term === 'cloud backup' && term.articleCount >= 1 && term.density > 0));
  assert.ok(result.gaps.every((term) => term.articleCount === 0 && term.priority > 0));
  assert.match(result.note, /Volume atau kesulitan pencarian tidak tersedia/);
  assert.equal(result.terms.some((term) => 'volume' in term || 'difficulty' in term), false);
  assert.equal(result.focusTerms[0], 'cloud backup');
});

test('keywords reject empty input through the API', async () => {
  const result = await request({ action: 'keywords' });
  assert.equal(result.status, 400);
  assert.match(result.data.error, /Isi topik/);
});

test('serp analyzes only returned results and keeps provider facts', async () => {
  const result = await request({ action: 'serp', q: 'cloud backup', lang: 'id', days: 7 }, {
    searchNews: async () => ({
      provider: 'bing', fallback: true, errors: ['searxng: kosong'],
      results: [
        { title: 'Cloud backup panduan', url: 'https://contoh.id/a', source: 'Contoh', date: '2026-12-18T00:00:00.000Z', snippet: 'cloud backup untuk usaha', publisherHostname: 'contoh.id', engines: ['Bing'] },
        { title: 'Berita lain', url: 'https://lain.id/b', source: 'Lain', date: 'invalid', snippet: '', publisherHostname: 'lain.id', engines: ['Bing', 'Bing'] },
        { title: 'Tidak valid', url: 'ftp://evil.example/x', snippet: '' },
        { title: 'Kredensial', url: 'https://user:pass@evil.example/x', snippet: '' },
      ],
    }),
  });
  assert.equal(result.status, 200);
  const data = result.data;
  assert.equal(data.count, 2);
  assert.equal(data.provider, 'bing');
  assert.equal(data.fallback, true);
  assert.deepEqual(data.results.map((item) => item.position), [1, 2]);
  assert.deepEqual(data.domains.map((item) => item.host).sort(), ['contoh.id', 'lain.id']);
  assert.deepEqual(data.engines, [{ engine: 'Bing', count: 2 }]);
  assert.deepEqual(data.dates, { datedCount: 1, unknownDateCount: 1, latest: '2026-12-18', oldest: '2026-12-18' });
  assert.deepEqual(data.queryCoverage.map((item) => [item.term, item.matches]), [['cloud', 1], ['backup', 1]]);
  assert.deepEqual(data.errors, ['searxng: kosong']);
  assert.equal(data.results[1].date, '');
  assert.match(data.note, /Tidak ada skor volume/);
});

test('serp reports provider failure without fabricated results', async () => {
  const failed = await request({ action: 'serp', q: 'topik' }, { searchNews: async () => { throw new Error('down'); } });
  assert.equal(failed.status, 502);
  assert.match(failed.data.error, /SERP gagal/);
  const empty = await analyzeSerpData('topik', 'id', 14, { provider: null, fallback: false, results: [], errors: [] });
  assert.equal(empty.count, 0);
  assert.equal(empty.provider, null);
  assert.deepEqual(empty.results, []);
});

test('sources use the existing extractor, enforce the cap, and keep fallback metadata', async () => {
  const urls = Array.from({ length: 10 }, (_, i) => `https://contoh.id/artikel-${i}`);
  const calls = [];
  const result = await request({
    action: 'sources',
    sources: [
      { url: urls[0], title: 'Satu', snippet: 'Ringkas' },
      { url: 'javascript:alert(1)', title: 'Tidak valid' },
      { url: 'https://user:pass@contoh.id/x', title: 'Kredensial' },
      ...urls.slice(3).map((url, i) => ({ url, title: `Sumber ${i + 3}` })),
    ].concat([{ url: urls[9], title: 'Sembilan' }]),
  }, {
    extractOne: async (url) => {
      calls.push(url);
      return { url, text: url.endsWith('0') ? 'Isi lengkap artikel yang cukup panjang untuk dipakai sebagai bukti. '.repeat(6) : '' };
    },
  });
  assert.equal(result.status, 200);
  assert.equal(result.data.limit, 8);
  assert.equal(result.data.count, 8);
  assert.equal(result.data.ignoredCount, 3);
  assert.deepEqual(result.data.sources.map((source) => source.status), ['full', 'invalid', 'invalid', 'title-only', 'title-only', 'title-only', 'title-only', 'title-only']);
  assert.deepEqual(calls, [urls[0], urls[3], urls[4], urls[5], urls[6], urls[7]]);
  assert.equal(result.data.sources[1].url, '');
  assert.equal(result.data.sources[0].publisherHostname, 'contoh.id');
  assert.match(result.data.note, /pagar URL/);
});

test('sources require at least one selection', async () => {
  const result = await request({ action: 'sources', sources: [] });
  assert.equal(result.status, 400);
  assert.match(result.data.error, /minimal satu sumber/);
});

test('sources skip an identical URL twice and report the duplicate', async () => {
  const calls = [];
  const result = await request({
    action: 'sources',
    sources: [
      { url: 'https://contoh.id/artikel-satu', title: 'Satu' },
      { url: 'https://contoh.id/artikel-satu', title: 'Satu lagi' },
    ],
  }, {
    extractOne: async (url) => { calls.push(url); return { url, text: 'Isi sumber contoh yang cukup panjang. '.repeat(8) }; },
  });
  assert.equal(result.status, 200);
  const data = result.data;
  assert.equal(data.ok, true);
  assert.equal(data.limit, 8);
  assert.equal(data.count, 1);
  assert.deepEqual(calls, ['https://contoh.id/artikel-satu']);
  assert.equal(data.sources.length, 1);
  assert.equal(data.sources[0].status, 'full');
  assert.equal(data.duplicateCount, 1);
  assert.deepEqual(data.duplicates, ['https://contoh.id/artikel-satu']);
  assert.deepEqual(data.urls, ['https://contoh.id/artikel-satu']);
  assert.equal(data.ignoredCount, 0);
  assert.match(data.note, /URL duplikat/);
});

test('sources treat host case, trailing slash and fragment as the same URL', async () => {
  const calls = [];
  const result = await request({
    action: 'sources',
    sources: [
      { url: 'https://Contoh.ID/artikel/dua/' },
      { url: 'https://contoh.id/artikel/dua#bagian' },
      { url: 'https://contoh.id/artikel/dua' },
    ],
  }, {
    extractOne: async (url) => { calls.push(url); return { url, text: '' }; },
  });
  assert.equal(result.status, 200);
  assert.equal(result.data.count, 1);
  assert.deepEqual(calls, ['https://contoh.id/artikel/dua/']);
  assert.equal(result.data.duplicateCount, 2);
  assert.equal(result.data.duplicates.length, 2);
  assert.equal(result.data.ignoredCount, 0);
});

test('sources keep different paths as distinct URLs', async () => {
  const calls = [];
  const result = await request({
    action: 'sources',
    sources: [
      { url: 'https://contoh.id/artikel/a' },
      { url: 'https://contoh.id/artikel/b' },
      { url: 'https://contoh.id/artikel/a?ref=1' },
    ],
  }, {
    extractOne: async (url) => { calls.push(url); return { url, text: '' }; },
  });
  assert.equal(result.status, 200);
  assert.equal(result.data.count, 3);
  assert.deepEqual(calls, [
    'https://contoh.id/artikel/a',
    'https://contoh.id/artikel/b',
    'https://contoh.id/artikel/a?ref=1',
  ]);
  assert.equal(result.data.duplicateCount, 0);
  assert.deepEqual(result.data.duplicates, []);
});

test('sources let duplicates fall through so eight unique URLs still fit the quota', async () => {
  const raw = [];
  for (let i = 0; i < 8; i++) {
    raw.push({ url: `https://contoh.id/unik-${i}` });
    if (i % 2 === 0) raw.push({ url: `https://CONTOH.id/unik-${i}/#ulang` });
  }
  raw.push({ url: 'https://contoh.id/unik-0/' });
  assert.ok(raw.length > 8);
  const calls = [];
  const result = await request({ action: 'sources', sources: raw }, {
    extractOne: async (url) => { calls.push(url); return { url, text: '' }; },
  });
  assert.equal(result.status, 200);
  assert.equal(result.data.count, 8);
  assert.equal(result.data.limit, 8);
  assert.equal(calls.length, 8);
  assert.equal(new Set(calls).size, 8);
  assert.deepEqual(result.data.sources.map((source) => source.index), [0, 1, 2, 3, 4, 5, 6, 7]);
  assert.equal(raw.length, 13);
  assert.equal(result.data.duplicateCount, 5);
  assert.equal(result.data.ignoredCount, 5);
});

test('sources handle empty or non-array input without crashing', async () => {
  const empty = await manageSources({ sources: [] });
  assert.equal(empty.count, 0);
  assert.deepEqual(empty.sources, []);
  assert.equal(empty.duplicateCount, 0);
  const missing = await manageSources({});
  assert.equal(missing.count, 0);
  assert.equal(missing.limit, 8);
  const notArray = await manageSources({ sources: 'bukan array' });
  assert.equal(notArray.count, 0);
  assert.deepEqual(notArray.duplicates, []);
});

test('sources keep the fields existing clients and tests rely on', async () => {
  const result = await request({
    action: 'sources',
    sources: [{ url: 'https://contoh.id/artikel-tiga', title: 'Tiga' }],
  }, { extractOne: async (url) => ({ url, text: '' }) });
  assert.equal(result.status, 200);
  for (const key of ['ok', 'limit', 'count', 'ignoredCount', 'duplicateCount', 'duplicates', 'urls', 'sources', 'note']) {
    assert.ok(key in result.data, `missing ${key}`);
  }
  assert.equal(typeof result.data.note, 'string');
  assert.equal(result.data.sources[0].textLength, 0);
  assert.equal(result.data.sources[0].hasFullText, false);
});

test('client renders duplicate source status with text content only', () => {
  const renderCode = html.slice(html.indexOf('function p3RenderSources('), html.indexOf('function p3RenderFacts('));
  const elements = { '#sourceOutput': { replaceChildren(...nodes) { this.nodes = nodes; } } };
  const ctx = {
    $: (selector) => elements[selector],
    p3State: {},
    p3El: (tag, props = {}, ...children) => ({ tag, props, children }),
    p3Table: () => ({ tag: 'table' }),
    p3Badge: (status) => ({ tag: 'span', props: { text: status } }),
    p3List: (items) => ({ tag: 'ul', children: items }),
  };
  runInNewContext(renderCode, ctx);
  ctx.p3RenderSources({
    count: 1, limit: 8, ignoredCount: 0, duplicateCount: 2,
    duplicates: ['https://contoh.id/a', 'https://contoh.id/b'],
    sources: [{ index: 0, title: 'A', url: 'https://contoh.id/a', status: 'title-only', textLength: 0 }],
    note: 'catatan',
  });
  const texts = JSON.stringify(elements['#sourceOutput'].nodes);
  assert.match(texts, /2 URL duplikat dilewati/);
  assert.equal(texts.includes('innerHTML'), false);
});

test('facts map claims to real evidence and flag unsupported numbers', async () => {
  const text = [
    '# Laporan',
    '',
    'Cloud backup melindungi data usaha dari kehilangan.',
    '',
    'Tingkat pemulihan mencapai 95 persen pada uji internal.',
    '',
    'Klaim tanpa dukungan sepenuhnya muncul di sini.',
  ].join('\n');
  const result = await request({
    action: 'facts',
    article: text,
    sources: [
      { url: 'https://contoh.id/sumber', title: 'Cloud backup melindungi data usaha', snippet: 'Pemulihan data cepat pada uji internal.', text: 'Cloud backup melindungi data usaha dari kehilangan. Uji internal menunjukkan pemulihan data yang cepat.' },
      { url: 'https://contoh.id/kosong', title: 'Sumber lain', snippet: '' },
    ],
  }, {
    extractOne: async (url) => ({ url, text: url.endsWith('sumber') ? 'Cloud backup melindungi data usaha dari kehilangan.' : '' }),
  });
  assert.equal(result.status, 200);
  const data = result.data;
  assert.equal(data.summary.total, 3);
  assert.equal(data.claims[0].status, 'supported');
  assert.equal(data.claims[0].evidence[0].sourceIndex, 1);
  assert.equal(data.claims[0].evidence[0].basis, 'extracted');
  assert.match(data.claims[0].evidence[0].excerpt, /Cloud backup|kehilangan/);
  assert.equal(data.claims[1].status, 'partial');
  assert.deepEqual(data.claims[1].unmatchedNumbers, ['95']);
  assert.equal(data.claims[2].status, 'unsupported');
  assert.equal(data.summary.extractedSources, 1);
  assert.equal(data.sources[1].basis, 'title');
  assert.equal(data.sources[1].hasText, false);
  assert.match(data.note, /bukan verifikasi kebenaran/);
});

test('facts prefer provided extracted text over another network fetch', async () => {
  const calls = [];
  const result = await request({
    action: 'facts',
    article: 'Backup mingguan melindungi data.',
    sources: [{ url: 'https://contoh.id/a', title: 'Backup mingguan', text: 'Backup mingguan melindungi data penting.' }],
  }, { extractOne: async (url) => { calls.push(url); return { url, text: '' }; } });
  assert.equal(result.status, 200);
  assert.deepEqual(calls, []);
  assert.equal(result.data.claims[0].status, 'supported');
  assert.equal(result.data.claims[0].evidence[0].basis, 'extracted');
});

test('facts require a draft', async () => {
  const result = await request({ action: 'facts', article: '   ' });
  assert.equal(result.status, 400);
  assert.match(result.data.error, /Draf kosong/);
});

test('seo reports heading, keyword, outline and brand checks from real text', () => {
  const body = article + '\n\n## Pemulihan data\n\nCloud backup mempercepat pemulihan data. Hubungi tim dukungan untuk bantuan.';
  const result = analyzeSeo({
    article: body,
    topic: 'cloud backup',
    targetWords: 28,
    brandVoice: 'ramah dan cepat',
    outline: '## Kenapa penting\n## Pemulihan data',
    lang: 'id',
  });
  assert.equal(result.focusSource, 'topic');
  assert.equal(result.metrics.titleHasKeyword, true);
  assert.ok(result.metrics.keywordOccurrences >= 2);
  assert.ok(result.metrics.keywordDensity > 0);
  assert.equal(result.metrics.headingCount, 2);
  assert.equal(result.outline.provided, true);
  assert.equal(result.outline.covered, 2);
  assert.deepEqual(result.outline.missing, []);
  assert.equal(result.brand.provided, true);
  assert.ok(result.brand.present.includes('cepat'));
  assert.deepEqual(result.brand.missing, ['ramah']);
  assert.equal(result.checks.find((check) => check.id === 'title').status, 'pass');
  assert.equal(result.checks.find((check) => check.id === 'outline_coverage').status, 'pass');
  assert.equal(result.checks.find((check) => check.id === 'word_count').status, 'fail');
  assert.equal(result.summary.fail, 1);
  assert.ok(result.summary.pass >= 5);
  assert.match(result.note, /bukan metrik peringkat/);
  const none = analyzeSeo({ article: '# T\n\nIsi pendek.', lang: 'en' });
  assert.equal(none.focusSource, 'none');
  assert.equal(none.checks.find((check) => check.id === 'headings').status, 'fail');
  assert.equal(none.metrics.wordCount, 2);
});

test('links only suggest internal URLs with anchors present in the draft', () => {
  const result = analyzeLinks({
    article: 'Gunakan cloud backup untuk data. Lalu baca panduan pemulihan.',
    site: 'contoh.id',
    candidates: [
      'https://contoh.id/backup | cloud backup',
      'https://evil.example/x | data',
      'https://contoh.id/panduan | panduan pemulihan',
      'https://contoh.id/ada | frasa tidak ada',
      'https://contoh.id/backup | cloud backup',
      'ftp://contoh.id/x | data',
    ].join('\n'),
  });
  assert.equal(result.site, 'contoh.id');
  assert.equal(result.suggestions.length, 2);
  assert.deepEqual(result.suggestions.map((item) => item.url), ['https://contoh.id/backup', 'https://contoh.id/panduan']);
  assert.deepEqual(result.suggestions.map((item) => item.originalText), ['cloud backup', 'panduan pemulihan']);
  assert.deepEqual(result.candidates, { totalLines: 6, validInternal: 3, invalid: 1, external: 1, duplicates: 1, emptyAnchor: 0, truncated: 0 });
  assert.deepEqual(result.skipped.map((item) => item.reason), ['not-found']);
  assert.match(result.note, /Tidak ada tautan atau URL yang dikarang/);
});

test('links skip protected ranges and existing internal links', () => {
  const draft = '# Judul\n\n`cloud backup` dan [cloud backup](https://contoh.id/lama).\n\n## cloud backup\n';
  const result = analyzeLinks({ article: draft, site: 'contoh.id', candidates: 'https://contoh.id/a | cloud backup' });
  assert.equal(result.existingInternalLinks, 1);
  assert.deepEqual(result.suggestions, []);
  assert.equal(result.skipped[0].reason, 'not-found');
});

test('links require a valid site domain and reject external candidates', async () => {
  const missing = await request({ action: 'links', article: 'Teks data.', site: 'bukan domain' });
  assert.equal(missing.status, 400);
  assert.match(missing.data.error, /domain website/);
  const external = analyzeLinks({ article: 'Teks data.', site: 'contoh.id', candidates: 'https://evil.example/x | data' });
  assert.deepEqual(external.suggestions, []);
  assert.equal(external.candidates.external, 1);
});

test('analysis route rejects unknown actions and unsupported methods safely', async () => {
  const res = new EventEmitter();
  res.setHeader = () => {};
  res.writeHead = (status) => { res.status = status; };
  res.end = (data) => { res.data = JSON.parse(data); };
  const req = Readable.from([Buffer.from(JSON.stringify({ action: 'unknown' }))]);
  Object.assign(req, { url: '/api/analysis', method: 'POST', socket: { remoteAddress: '127.0.0.1' }, headers: {} });
  await route(req, res);
  assert.equal(res.status, 400);
  assert.match(res.data.error, /tidak dikenal/);
});

test('analysis route serves seo end-to-end through the local API', async () => {
  const res = new EventEmitter();
  res.setHeader = () => {};
  res.writeHead = (status) => { res.status = status; };
  res.end = (data) => { res.data = JSON.parse(data); };
  const req = Readable.from([Buffer.from(JSON.stringify({ action: 'seo', article: '# Cloud backup\n\n## Satu\n\nCloud backup melindungi data.', topic: 'cloud backup', targetWords: 200 }))]);
  Object.assign(req, { url: '/api/analysis', method: 'POST', socket: { remoteAddress: '127.0.0.1' }, headers: {} });
  await route(req, res);
  assert.equal(res.status, 200);
  assert.equal(res.data.focusKeyword, 'cloud backup');
  assert.ok(res.data.checks.length >= 8);
});

const html = readFileSync(require.resolve('../public/index.html'), 'utf8');
const clientCode = html.slice(html.indexOf('function p3SafeHref('), html.indexOf("$('#btnKeywords').onclick"));

function clientContext(outValue) {
  const out = { value: outValue };
  const ctx = { $: () => out, URL, document: { createElement: () => ({}) } };
  runInNewContext(clientCode, ctx);
  return { ctx, out };
}

test('applying selected links wraps exact anchors and keeps earlier offsets valid', () => {
  const original = 'Gunakan cloud backup lalu baca panduan pemulihan.';
  const { ctx } = clientContext(original);
  const suggestions = [
    { url: 'https://contoh.id/backup', originalText: 'cloud backup', start: original.indexOf('cloud backup'), end: original.indexOf('cloud backup') + 'cloud backup'.length },
    { url: 'https://contoh.id/panduan', originalText: 'panduan pemulihan', start: original.indexOf('panduan pemulihan'), end: original.indexOf('panduan pemulihan') + 'panduan pemulihan'.length },
  ];
  const applied = ctx.p3ApplyLinks(original, suggestions);
  assert.equal(applied, 'Gunakan [cloud backup](https://contoh.id/backup) lalu baca [panduan pemulihan](https://contoh.id/panduan).');
  assert.throws(() => ctx.p3ApplyLinks(original, [{ ...suggestions[0], url: 'javascript:alert(1)' }]), /Tidak ada tautan/);
  assert.throws(() => ctx.p3ApplyLinks(original, []), /Tidak ada tautan/);
});

test('client stale gate ignores results computed from an older draft', () => {
  const original = '# Draft lama';
  const { ctx, out } = clientContext(original);
  assert.equal(ctx.p3ArticleStale(original), false);
  out.value = '# Draft baru';
  assert.equal(ctx.p3ArticleStale(original), true);
});

test('keyword action discards a response when the draft changed during the request', async () => {
  const code = html.slice(html.indexOf('function p3ArticleStale('), html.indexOf("$('#btnSerp').onclick"));
  const out = { value: '# Draf awal' };
  const elements = {
    '#out': out,
    '#topic': { value: 'cloud backup' }, '#query': { value: '' }, '#notes': { value: '' },
    '#brandVoice': { value: '' }, '#outline': { value: '' }, '#lang': { value: 'id' },
    '#keywordsOutput': { replaceChildren() { throw new Error('render must not run'); } },
    '#btnKeywords': {},
  };
  const messages = [];
  let release;
  const context = {
    $: (selector) => elements[selector],
    state: { ctrl: new AbortController() },
    guarded: (fn) => fn(),
    status: (message, error) => messages.push({ message, error: Boolean(error) }),
    picked: () => [],
    p3State: { serp: null },
    api: () => new Promise((resolve) => { release = resolve; }),
    AbortController, Response, JSON,
  };
  runInNewContext(code, context);
  let rendered = 0;
  context.p3RenderKeywords = () => rendered++;
  const run = elements['#btnKeywords'].onclick();
  out.value = '# Draf berubah';
  release(new Response(JSON.stringify({ terms: [], gaps: [], overused: [], focusTerms: [], articleWords: 1, sourceCount: 0, serpResultCount: 0, note: 'x' }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
  await run;
  assert.equal(rendered, 0);
  assert.match(messages.at(-1).message, /Draf berubah/);
  assert.equal(messages.at(-1).error, true);
});

test('link apply requires an explicit click, a matching draft, and records a version', () => {
  const code = html.slice(html.indexOf("$('#btnApplyLinks').onclick"), html.indexOf('state.recordVersion = rememberVersion'));
  const out = { value: 'Gunakan cloud backup.' };
  const linkOutput = { querySelectorAll: () => [{ dataset: { p3Link: '0' } }], replaceChildren(...nodes) { this.nodes = nodes; } };
  const elements = { '#out': out, '#linkOutput': linkOutput, '#btnApplyLinks': { disabled: false } };
  const changes = [];
  const messages = [];
  const context = {
    $: (selector) => elements[selector],
    guarded: (fn) => {
      try { return fn(); }
      catch (error) { messages.push({ message: error.message, error: true }); return undefined; }
    },
    status: (message, error) => messages.push({ message, error: Boolean(error) }),
    changeArticle: (markdown, kind) => { changes.push({ markdown, kind }); out.value = markdown; },
    p3El: (tag, props = {}, ...children) => ({ tag, props, children }),
    p3State: {
      links: [{ url: 'https://contoh.id/backup', originalText: 'cloud backup', start: 8, end: 20 }],
      linksArticle: 'Gunakan cloud backup.',
    },
    p3ApplyLinks: (markdown, selected) => markdown.replace('cloud backup', `[cloud backup](${selected[0].url})`),
  };
  runInNewContext(code, context);
  assert.deepEqual(changes, []);
  elements['#btnApplyLinks'].onclick();
  assert.deepEqual(changes, [{ markdown: 'Gunakan [cloud backup](https://contoh.id/backup).', kind: 'Tautan internal' }]);
  assert.match(messages.at(-1).message, /1 tautan internal diterapkan/);
  assert.equal(context.p3State.links.length, 0);
  context.p3State.links = [{ url: 'https://contoh.id/backup', originalText: 'cloud backup', start: 8, end: 20 }];
  context.p3State.linksArticle = 'Draf lain';
  elements['#btnApplyLinks'].onclick();
  assert.match(messages.at(-1).message, /Draf berubah sejak analisis/);
  assert.equal(messages.at(-1).error, true);
  assert.equal(changes.length, 1);
});
