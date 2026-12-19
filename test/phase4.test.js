'use strict';
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { Readable } = require('node:stream');
const fs = require('node:fs');
const fsp = fs.promises;
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const {
  phase4, getPhase4Runtime, resetPhase4Runtime, Phase4Runtime, lib,
} = require('../server');

const tempDirs = [];

async function makeTempDir() {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'artikel-ai-p4-'));
  tempDirs.push(dir);
  return dir;
}

async function rmDir(dir) {
  if (!dir) return;
  try {
    await fsp.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  } catch (error) {
    if (!['ENOTEMPTY', 'EBUSY', 'EPERM'].includes(error?.code)) throw error;
    await sleep(100);
    await fsp.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
}

function applyEnv(values) {
  const previous = {};
  for (const key of Object.keys(values)) previous[key] = process.env[key];
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = String(value);
  }
  return () => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  };
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(check, label = 'condition', timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  let lastError = null;
  while (Date.now() < deadline) {
    try {
      const value = await check();
      if (value) return value;
    } catch (error) {
      lastError = error;
    }
    await sleep(10);
  }
  throw new Error(`Timeout waiting for ${label}${lastError ? `: ${lastError.message}` : ''}`);
}

function resCollector() {
  const res = new EventEmitter();
  res.headers = {};
  res.chunks = [];
  res.status = 0;
  res.headersSent = false;
  res.setHeader = (name, value) => { res.headers[String(name).toLowerCase()] = value; };
  res.writeHead = (code, headers) => {
    res.status = code;
    res.headersSent = true;
    if (headers && typeof headers === 'object') {
      for (const [key, value] of Object.entries(headers)) res.headers[String(key).toLowerCase()] = value;
    }
    return res;
  };
  res.write = (chunk) => {
    res.chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
    return true;
  };
  res.end = (chunk) => {
    if (chunk !== undefined) res.chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
    res.body = Buffer.concat(res.chunks);
    res.text = res.body.toString('utf8');
    const type = String(res.headers['content-type'] || '');
    if (type.includes('application/json')) {
      try { res.data = JSON.parse(res.text); } catch {}
    }
    res.ended = true;
    return res;
  };
  res.destroy = () => {};
  return res;
}

async function apiCall(method, target, body, deps) {
  const url = new URL(target, 'http://local');
  const payload = body === undefined ? [] : [Buffer.from(JSON.stringify(body))];
  const req = Readable.from(payload);
  req.method = method;
  req.url = target;
  const res = resCollector();
  await phase4(req, res, url, deps || {});
  return res;
}

function createWpFetch(handler) {
  const calls = [];
  const fn = async (url, options = {}) => {
    const bodyBuffer = options.body === undefined || options.body === null
      ? null
      : (Buffer.isBuffer(options.body) ? options.body : Buffer.from(String(options.body)));
    const record = {
      url: String(url),
      method: String(options.method || 'GET').toUpperCase(),
      headers: { ...(options.headers || {}) },
      bodyBuffer,
      bodyText: bodyBuffer ? bodyBuffer.toString('utf8') : '',
    };
    calls.push(record);
    const result = await handler(record, calls.length);
    if (result instanceof Error) throw result;
    if (result && typeof result.status === 'number'
      && typeof result.text === 'function'
      && result.headers && typeof result.headers.get === 'function') {
      return result;
    }
    const hasEnvelope = result && typeof result === 'object' && Object.prototype.hasOwnProperty.call(result, 'body');
    const status = hasEnvelope && typeof result.status === 'number' ? result.status : 200;
    const rawBody = hasEnvelope ? result.body : result;
    const headers = { 'content-type': 'application/json', ...(result?.headers || {}) };
    return new Response(typeof rawBody === 'string' ? rawBody : JSON.stringify(rawBody ?? null), { status, headers });
  };
  fn.calls = calls;
  return fn;
}

function createRouterFetch(article, usage) {
  const calls = [];
  const fn = async (url, options = {}) => {
    calls.push({
      url: String(url),
      method: String(options.method || 'GET').toUpperCase(),
      headers: { ...(options.headers || {}) },
      body: options.body ? JSON.parse(options.body) : null,
    });
    const events = [];
    if (usage) events.push(`data: ${JSON.stringify({ choices: [{ delta: { content: '' } }], usage })}\n\n`);
    events.push(`data: ${JSON.stringify({ choices: [{ delta: { content: article } }] })}\n\n`);
    events.push('data: [DONE]\n\n');
    return new Response(events.join(''), { headers: { 'content-type': 'text/event-stream' } });
  };
  fn.calls = calls;
  return fn;
}

async function tempEnv(env = {}) {
  const dir = await makeTempDir();
  const restore = applyEnv({
    DATA_DIR: dir,
    SITE_SECRET_KEY: 'p4-test-site-secret',
    ALLOW_INSECURE_WP: undefined,
    AUTO_PUBLISH_ENABLED: undefined,
    WORKFLOW_AUTO_APPROVE: undefined,
    ...env,
  });
  return { dir, restore };
}

async function runtimeApi(env = {}) {
  const { dir, restore } = await tempEnv(env);
  resetPhase4Runtime();
  const runtime = await getPhase4Runtime();
  return {
    dir,
    runtime,
    cleanup: async () => {
      runtime.stopTimers();
      resetPhase4Runtime();
      restore();
      await rmDir(dir);
    },
  };
}

async function directRuntime(deps = {}, env = {}) {
  const { dir, restore } = await tempEnv(env);
  const runtime = new Phase4Runtime({ dataDir: dir, deps });
  await runtime.init();
  return {
    dir,
    runtime,
    cleanup: async () => {
      runtime.stopTimers();
      resetPhase4Runtime();
      restore();
      await rmDir(dir);
    },
  };
}

async function makeQueue(dir, deps = {}, options = {}) {
  const store = new lib.store.JsonStore({ dataDir: dir });
  await store.init();
  const queue = new lib.jobs.JobQueue({ store, deps, ...options });
  await queue.init();
  return { store, queue };
}

async function markJobCompleted(queue, id) {
  await queue.update(id, (draft) => {
    draft.status = 'completed';
    draft.finishedAt = new Date().toISOString();
  });
}

async function addCompletedJob(queue, keyword, extra = {}) {
  const created = await queue.createJob({
    keyword,
    siteId: extra.siteId || 'site_1',
    focusKeyword: keyword,
    brief: { model: 'vendor/m', lang: 'id', words: 200, tone: 'netral', angle: 'praktis', articleFormat: 'excerpt' },
  });
  const id = created.job.id;
  await markJobCompleted(queue, id);
  await queue.saveArtifact(id, {
    article: `# ${keyword}\n\nIsi ${keyword}.\n\nEXCERPT: Ringkas ${keyword}.`,
    slug: lib.markdown.slugify(keyword),
    focusKeyword: keyword,
  });
  return id;
}

const siteFixture = (secret = 'wp-secret-marker') => ({
  url: 'https://contoh.id',
  username: 'editor',
  appPasswordPlain: secret,
});

after(async () => {
  resetPhase4Runtime();
  for (const dir of tempDirs) {
    try { await rmDir(dir); } catch {}
  }
});

/* ===================== 1. Multi-site ===================== */

test('P4 sites: validation rejects invalid URLs, insecure HTTP by default, and missing SITE_SECRET_KEY', async () => {
  const ctx = await runtimeApi();
  try {
    const badUrl = await apiCall('POST', '/api/sites', {
      name: 'X', url: 'ftp://contoh.id', username: 'u', appPassword: 'p',
    });
    assert.equal(badUrl.status, 400);
    assert.match(badUrl.data.error, /URL situs tidak valid/);

    const credUrl = await apiCall('POST', '/api/sites', {
      name: 'X', url: 'https://user:pass@contoh.id', username: 'u', appPassword: 'p',
    });
    assert.equal(credUrl.status, 400);

    const httpUrl = await apiCall('POST', '/api/sites', {
      name: 'X', url: 'http://contoh.id', username: 'u', appPassword: 'p',
    });
    assert.equal(httpUrl.status, 400);
    assert.match(httpUrl.data.error, /HTTPS/);

    const noName = await apiCall('POST', '/api/sites', {
      url: 'https://contoh.id', username: 'u', appPassword: 'p',
    });
    assert.equal(noName.status, 400);
    assert.match(noName.data.error, /Nama situs/);

    const noUser = await apiCall('POST', '/api/sites', {
      name: 'X', url: 'https://contoh.id', appPassword: 'p',
    });
    assert.equal(noUser.status, 400);
    assert.match(noUser.data.error, /Username/);

    const noPass = await apiCall('POST', '/api/sites', {
      name: 'X', url: 'https://contoh.id', username: 'u',
    });
    assert.equal(noPass.status, 400);
    assert.match(noPass.data.error, /Kata sandi/);

    const restoreKey = applyEnv({ SITE_SECRET_KEY: undefined });
    try {
      const noKey = await apiCall('POST', '/api/sites', {
        name: 'X', url: 'https://contoh.id', username: 'u', appPassword: 'p',
      });
      assert.equal(noKey.status, 400);
      assert.match(noKey.data.error, /SITE_SECRET_KEY/);
    } finally {
      restoreKey();
    }

    const restoreHttp = applyEnv({ ALLOW_INSECURE_WP: 'true' });
    try {
      const ok = await apiCall('POST', '/api/sites', {
        name: 'Lokal', url: 'http://contoh.id/', username: 'u', appPassword: 'p',
      });
      assert.equal(ok.status, 201);
      assert.equal(ok.data.site.url, 'http://contoh.id');
    } finally {
      restoreHttp();
    }
  } finally {
    await ctx.cleanup();
  }
});

test('P4 sites: create/update encrypts appPassword at rest and responses stay redacted', async () => {
  const secret = 'P4_WP_SECRET_MARKER_abc123';
  const fresh = 'P4_WP_NEW_SECRET_xyz789';
  const ctx = await runtimeApi();
  try {
    const created = await apiCall('POST', '/api/sites', {
      name: 'Contoh',
      url: 'https://contoh.id/',
      username: 'editor',
      appPassword: secret,
      wordpress: { defaultStatus: 'publish', defaultCategoryIds: ['2', 'bad', 2], defaultTags: ['a', 'b'] },
      defaults: { words: 777, lang: 'en', tone: 'santai', angle: 'berita' },
    });
    assert.equal(created.status, 201);
    const site = created.data.site;
    assert.equal(site.url, 'https://contoh.id');
    assert.equal(site.username, 'editor');
    assert.equal(site.hasCredential, true);
    assert.equal('appPassword' in site, false);
    assert.equal(JSON.stringify(created.data).includes(secret), false);

    const rawPath = path.join(ctx.dir, 'sites.json');
    const rawText = await fsp.readFile(rawPath, 'utf8');
    assert.equal(rawText.includes(secret), false);
    const stored = JSON.parse(rawText).sites.find((item) => item.id === site.id);
    assert.ok(stored);
    assert.equal(typeof stored.appPassword.salt, 'string');
    assert.equal(typeof stored.appPassword.iv, 'string');
    assert.equal(typeof stored.appPassword.tag, 'string');
    assert.equal(typeof stored.appPassword.data, 'string');
    assert.notEqual(stored.appPassword.data, secret);
    assert.equal(stored.wordpress.defaultStatus, 'publish');
    assert.deepEqual(stored.wordpress.defaultCategoryIds, [2]);
    assert.deepEqual(stored.wordpress.defaultTags, ['a', 'b']);
    assert.equal(stored.defaults.words, 777);
    assert.equal(stored.defaults.lang, 'en');
    const cipherBefore = stored.appPassword.data;

    const list = await apiCall('GET', '/api/sites');
    assert.equal(list.status, 200);
    assert.equal(list.data.sites.length, 1);
    assert.equal('appPassword' in list.data.sites[0], false);
    assert.equal(JSON.stringify(list.data).includes(secret), false);

    const detail = await apiCall('GET', `/api/sites/${site.id}`);
    assert.equal(detail.status, 200);
    assert.equal(detail.data.site.id, site.id);
    assert.equal('appPassword' in detail.data.site, false);
    assert.equal(JSON.stringify(detail.data).includes(secret), false);

    const kept = await apiCall('PUT', `/api/sites/${site.id}`, { name: 'Contoh Baru', appPassword: '', defaults: { words: 900 } });
    assert.equal(kept.status, 200);
    assert.equal(kept.data.site.name, 'Contoh Baru');
    assert.equal(kept.data.site.hasCredential, true);
    assert.equal('appPassword' in kept.data.site, false);
    const afterKeep = JSON.parse(await fsp.readFile(rawPath, 'utf8'));
    assert.equal(afterKeep.sites[0].appPassword.data, cipherBefore);
    assert.equal(afterKeep.sites[0].defaults.words, 900);
    assert.equal(afterKeep.sites[0].defaults.lang, 'en');

    const rekeyed = await apiCall('PUT', `/api/sites/${site.id}`, { appPassword: fresh });
    assert.equal(rekeyed.status, 200);
    assert.equal(rekeyed.data.site.hasCredential, true);
    assert.equal(JSON.stringify(rekeyed.data).includes(fresh), false);
    const afterRekeyText = await fsp.readFile(rawPath, 'utf8');
    assert.equal(afterRekeyText.includes(secret), false);
    assert.equal(afterRekeyText.includes(fresh), false);
    const afterRekey = JSON.parse(afterRekeyText);
    assert.notEqual(afterRekey.sites[0].appPassword.data, cipherBefore);

    const cleared = await apiCall('PUT', `/api/sites/${site.id}`, { appPassword: null });
    assert.equal(cleared.status, 200);
    assert.equal(cleared.data.site.hasCredential, false);
    assert.equal('appPassword' in cleared.data.site, false);
    const afterClear = JSON.parse(await fsp.readFile(rawPath, 'utf8'));
    assert.equal(afterClear.sites[0].appPassword, null);
    const listAfterClear = await apiCall('GET', '/api/sites');
    assert.equal(listAfterClear.data.sites[0].hasCredential, false);

    const badUpdate = await apiCall('PUT', `/api/sites/${site.id}`, { url: 'ftp://contoh.id' });
    assert.equal(badUpdate.status, 400);
    assert.match(badUpdate.data.error, /URL situs tidak valid/);

    const missingDetail = await apiCall('GET', '/api/sites/site_missing');
    assert.equal(missingDetail.status, 404);
    const missingDelete = await apiCall('DELETE', '/api/sites/site_missing');
    assert.equal(missingDelete.status, 404);
  } finally {
    await ctx.cleanup();
  }
});

test('P4 sites: delete guard returns 409 while an active job or schedule references the site', async () => {
  const ctx = await runtimeApi();
  try {
    const created = await apiCall('POST', '/api/sites', {
      name: 'Guard', url: 'https://contoh.id', username: 'editor', appPassword: 'guard-secret',
    });
    assert.equal(created.status, 201);
    const siteId = created.data.site.id;
    ctx.runtime.jobs.stop();

    const jobResult = await ctx.runtime.jobs.createJob({ keyword: 'site guard', siteId, brief: { model: 'vendor/m' } });
    assert.equal(jobResult.status, 201);
    const jobId = jobResult.job.id;
    assert.equal(jobResult.job.status, 'pending');

    const blockedJob = await apiCall('DELETE', `/api/sites/${siteId}`);
    assert.equal(blockedJob.status, 409);
    assert.match(blockedJob.data.error, /masih dipakai/);

    const cancelledJob = await ctx.runtime.jobs.cancel(jobId);
    assert.equal(cancelledJob.status, 202);
    assert.equal((await ctx.runtime.jobs.get(jobId)).status, 'cancelled');

    const scheduleResult = await ctx.runtime.scheduler.create({
      jobId, siteId, localDateTime: '2099-12-20T09:00', timeZone: 'Asia/Jakarta',
    });
    assert.equal(scheduleResult.status, 201);
    assert.equal(scheduleResult.schedule.status, 'scheduled');

    const blockedSchedule = await apiCall('DELETE', `/api/sites/${siteId}`);
    assert.equal(blockedSchedule.status, 409);

    const cancelledSchedule = await ctx.runtime.scheduler.cancel(scheduleResult.schedule.id);
    assert.equal(cancelledSchedule.status, 200);

    const removed = await apiCall('DELETE', `/api/sites/${siteId}`);
    assert.equal(removed.status, 200);
    assert.deepEqual(removed.data, { ok: true, id: siteId });
    const gone = await apiCall('GET', `/api/sites/${siteId}`);
    assert.equal(gone.status, 404);
  } finally {
    await ctx.cleanup();
  }
});

test('P4 sites: test connection uses Basic auth against mock WordPress without exposing credentials', async () => {
  const secret = 'P4_CONN_SECRET_abc';
  const ctx = await runtimeApi();
  try {
    const created = await apiCall('POST', '/api/sites', {
      name: 'Koneksi', url: 'https://contoh.id', username: 'editor', appPassword: secret,
    });
    assert.equal(created.status, 201);
    const siteId = created.data.site.id;

    const mock = createWpFetch((record) => {
      if (record.url.includes('/users/me')) return { id: 7, name: 'Editor' };
      return { status: 404, body: { code: 'rest_no_route' } };
    });
    const tested = await apiCall('POST', `/api/sites/${siteId}/test`, undefined, { fetch: mock });
    assert.equal(tested.status, 200);
    assert.equal(tested.data.ok, true);
    assert.deepEqual(tested.data.user, { id: 7, name: 'Editor' });
    assert.equal(mock.calls.length, 1);
    const call = mock.calls[0];
    assert.equal(call.method, 'GET');
    assert.equal(call.url, 'https://contoh.id/wp-json/wp/v2/users/me?context=edit');
    assert.equal(call.headers.Authorization, 'Basic ' + Buffer.from(`editor:${secret}`).toString('base64'));
    assert.equal(JSON.stringify(tested.data).includes(secret), false);
    assert.equal(JSON.stringify(tested.data).includes('Basic '), false);

    const failing = createWpFetch(() => ({ status: 401, body: { code: 'rest_cannot_view' } }));
    const failed = await apiCall('POST', `/api/sites/${siteId}/test`, undefined, { fetch: failing });
    assert.equal(failed.status, 200);
    assert.equal(failed.data.ok, false);
    assert.equal(failed.data.code, 'auth-failed');
    assert.equal(JSON.stringify(failed.data).includes(secret), false);

    const missing = await apiCall('POST', '/api/sites/site_missing/test', undefined, { fetch: mock });
    assert.equal(missing.status, 404);
  } finally {
    await ctx.cleanup();
  }
});

/* ===================== 2. WordPress publishing ===================== */

test('P4 WordPress: create draft/publish and update send Basic auth, terms, slug, and escaped HTML', async () => {
  const secret = 'P4_WP_SECRET_MARKER_123';
  const site = siteFixture(secret);
  let nextId = 100;
  const mock = createWpFetch((record) => {
    if (record.method === 'POST' && /\/posts$/.test(record.url)) {
      const body = JSON.parse(record.bodyText);
      const id = ++nextId;
      return { id, link: `https://contoh.id/post-${id}/`, status: body.status, slug: body.slug };
    }
    if (record.method === 'POST' && /\/posts\/\d+$/.test(record.url)) {
      const body = JSON.parse(record.bodyText);
      const id = Number(record.url.split('/').pop());
      return { id, link: `https://contoh.id/post-${id}/`, status: body.status, slug: body.slug };
    }
    return { status: 404, body: { code: 'rest_no_route' } };
  });
  const markdown = '# Judul Uji\n\nParagraf **tebal** dan [tautan](https://contoh.id/x).';

  const draft = await lib.wordpress.createWordPressPost(site, {
    title: 'Judul Uji', markdown, excerpt: 'Ringkas', slug: 'judul-uji', status: 'draft',
    categories: [2, 3], tags: [4], featuredMedia: 55, author: 7,
  }, { fetch: mock });
  assert.equal(draft.postId, 101);
  assert.equal(draft.status, 'draft');
  assert.equal(draft.slug, 'judul-uji');
  assert.equal(draft.url, 'https://contoh.id/post-101/');

  const first = mock.calls[0];
  assert.equal(first.method, 'POST');
  assert.equal(first.url, 'https://contoh.id/wp-json/wp/v2/posts');
  assert.equal(first.headers.Authorization, 'Basic ' + Buffer.from(`editor:${secret}`).toString('base64'));
  const payload = JSON.parse(first.bodyText);
  assert.equal(payload.title, 'Judul Uji');
  assert.equal(payload.status, 'draft');
  assert.equal(payload.slug, 'judul-uji');
  assert.equal(payload.excerpt, 'Ringkas');
  assert.deepEqual(payload.categories, [2, 3]);
  assert.deepEqual(payload.tags, [4]);
  assert.equal(payload.featured_media, 55);
  assert.equal(payload.author, 7);
  assert.match(payload.content, /<h1>Judul Uji<\/h1>/);
  assert.match(payload.content, /<strong>tebal<\/strong>/);
  assert.match(payload.content, /<a href="https:\/\/contoh\.id\/x" rel="noopener noreferrer">tautan<\/a>/);
  assert.equal(payload.content.includes('# Judul Uji'), false);

  const published = await lib.wordpress.createWordPressPost(site, {
    title: 'Judul Uji', markdown, slug: 'judul-uji', status: 'publish',
  }, { fetch: mock });
  assert.equal(published.status, 'publish');
  const publishedPayload = JSON.parse(mock.calls[1].bodyText);
  assert.equal(publishedPayload.status, 'publish');
  assert.equal('excerpt' in publishedPayload, false);
  assert.equal('categories' in publishedPayload, false);

  const updated = await lib.wordpress.updateWordPressPost(site, 42, {
    title: 'Update', markdown: 'Isi baru', slug: 'update', status: 'publish',
  }, { fetch: mock });
  assert.equal(updated.postId, 42);
  assert.equal(mock.calls[2].url, 'https://contoh.id/wp-json/wp/v2/posts/42');
  const updatedPayload = JSON.parse(mock.calls[2].bodyText);
  assert.equal(updatedPayload.title, 'Update');
  assert.match(updatedPayload.content, /Isi baru/);

  const viaPostId = await lib.wordpress.publishArticle(site, {
    title: 'Lagi', markdown: 'Isi lagi', slug: 'lagi', status: 'publish',
  }, { postId: 42 }, { fetch: mock });
  assert.equal(viaPostId.mode, 'update');
  assert.equal(viaPostId.postId, 42);
  assert.equal(mock.calls[3].url.endsWith('/posts/42'), true);

  const viaCreate = await lib.wordpress.publishArticle(site, {
    title: 'Baru', markdown: 'Isi baru', slug: 'baru', status: 'draft',
  }, {}, { fetch: mock });
  assert.equal(viaCreate.mode, 'create');
  assert.equal(mock.calls[4].url.endsWith('/wp-json/wp/v2/posts'), true);

  const failure = createWpFetch(() => ({ status: 401, body: { code: 'rest_not_logged_in' } }));
  await assert.rejects(
    () => lib.wordpress.createWordPressPost(site, { title: 'Gagal', markdown: 'x', status: 'draft' }, { fetch: failure }),
    (error) => {
      assert.equal(error.code, 'auth-failed');
      assert.equal(error.status, 401);
      assert.equal(String(error.message).includes(secret), false);
      return true;
    },
  );
});

test('P4 WordPress: featured media upload uses multipart, safe filename, and alt text', async () => {
  const site = siteFixture('wp-secret-media');
  const buffer = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3, 4]);
  const mock = createWpFetch(() => ({ id: 55, source_url: 'https://contoh.id/wp-content/uploads/cover.png' }));

  const result = await lib.wordpress.uploadFeaturedImage(site, {
    filename: '../evil "cover".png',
    contentType: 'image/png',
    buffer,
    altText: 'Gambar sampul',
  }, { fetch: mock });
  assert.deepEqual(result, { id: 55, url: 'https://contoh.id/wp-content/uploads/cover.png' });

  const call = mock.calls[0];
  assert.equal(call.method, 'POST');
  assert.equal(call.url, 'https://contoh.id/wp-json/wp/v2/media');
  assert.match(call.headers['Content-Type'], /^multipart\/form-data; boundary=----ArtikelAI/);
  const boundary = call.headers['Content-Type'].split('boundary=')[1];
  assert.ok(Buffer.isBuffer(call.bodyBuffer));
  assert.ok(call.bodyBuffer.includes(Buffer.from('name="file"; filename="evil _cover_.png"')));
  assert.ok(call.bodyBuffer.includes(Buffer.from('Content-Type: image/png')));
  assert.ok(call.bodyBuffer.includes(Buffer.from('name="alt_text"')));
  assert.ok(call.bodyBuffer.includes(Buffer.from('Gambar sampul')));
  assert.ok(call.bodyBuffer.includes(buffer));
  assert.ok(call.bodyBuffer.includes(Buffer.from(`--${boundary}--\r\n`)));

  await assert.rejects(
    () => lib.wordpress.uploadFeaturedImage(site, { filename: 'x.png', contentType: 'image/png', buffer: Buffer.alloc(0) }, { fetch: mock }),
    (error) => { assert.equal(error.code, 'invalid-file'); return true; },
  );
});

test('P4 WordPress: resolveTerms maps existing terms and creates missing only when allowed', async () => {
  const site = siteFixture('wp-secret-terms');
  const mock = createWpFetch((record) => {
    if (record.method === 'GET' && record.url.includes('/categories?')) {
      return [{ id: 3, name: 'Bisnis' }, { id: 4, name: 'Teknologi' }];
    }
    if (record.method === 'POST' && record.url.endsWith('/categories')) {
      return { id: 9, name: JSON.parse(record.bodyText).name };
    }
    return { status: 404, body: { code: 'rest_no_route' } };
  });

  const noCreate = await lib.wordpress.resolveTerms(site, 'categories', ['bisnis', 7, 'Baru'], { fetch: mock });
  assert.equal(noCreate.taxonomy, 'categories');
  assert.deepEqual(noCreate.ids, [7, 3]);
  assert.deepEqual(noCreate.missing, ['Baru']);
  assert.deepEqual(noCreate.created, []);
  assert.equal(mock.calls.filter((call) => call.method === 'POST').length, 0);
  assert.equal(mock.calls[0].url, 'https://contoh.id/wp-json/wp/v2/categories?per_page=100&page=1');

  const before = mock.calls.length;
  const created = await lib.wordpress.resolveTerms(site, 'categories', ['bisnis', 'Baru'], {
    fetch: mock, createMissingTerms: true,
  });
  assert.deepEqual(created.ids, [3, 9]);
  assert.deepEqual(created.created, [{ name: 'Baru', id: 9 }]);
  assert.deepEqual(created.missing, []);
  const postCall = mock.calls.slice(before).find((call) => call.method === 'POST');
  assert.equal(postCall.url, 'https://contoh.id/wp-json/wp/v2/categories');
  assert.equal(postCall.headers['Content-Type'], 'application/json');
  assert.deepEqual(JSON.parse(postCall.bodyText), { name: 'Baru' });
});

test('P4 WordPress: publishJob stores postId/url, redacts credentials, and maps errors safely', async () => {
  const wpSecret = 'wp-secret-publish-marker';
  const siteSecret = 'p4-site-secret-publish';
  const wpMock = createWpFetch((record) => {
    if (wpMock.mode === '401') return { status: 401, body: { code: 'rest_not_logged_in' } };
    if (wpMock.mode === 'network') return new Error(`network fail ${wpSecret}`);
    const body = JSON.parse(record.bodyText);
    return { id: 77, link: `https://contoh.id/${body.slug}/`, status: body.status, slug: body.slug };
  });
  wpMock.mode = 'ok';
  const ctx = await directRuntime({ fetch: wpMock }, { SITE_SECRET_KEY: siteSecret });
  const logs = [];
  const originalConsole = { log: console.log, warn: console.warn, error: console.error };
  const restoreConsole = () => Object.assign(console, originalConsole);
  for (const key of Object.keys(originalConsole)) {
    console[key] = (...args) => { logs.push(args.map(String).join(' ')); };
  }
  try {
    ctx.runtime.jobs.stop();
    const createdSite = await ctx.runtime.sites.create({
      name: 'Publish', url: 'https://contoh.id', username: 'editor', appPassword: wpSecret,
    });
    assert.equal(createdSite.status, 201);
    const siteId = createdSite.site.id;

    const createdJob = await ctx.runtime.jobs.createJob({
      keyword: 'publish topik', siteId, focusKeyword: 'publish topik',
      brief: { model: 'vendor/m', lang: 'id', words: 200 },
    });
    const jobId = createdJob.job.id;
    await markJobCompleted(ctx.runtime.jobs, jobId);
    await ctx.runtime.jobs.saveArtifact(jobId, {
      article: '# Artikel Publish\n\nIsi artikel publish.\n\nEXCERPT: Ringkas publish.',
      slug: 'artikel-publish',
      focusKeyword: 'publish topik',
    });

    const published = await ctx.runtime.jobs.publishJob(jobId, { mode: 'publish', approved: true });
    assert.equal(published.status, 200);
    assert.equal(published.wordpress.siteId, siteId);
    assert.equal(published.wordpress.postId, 77);
    assert.equal(published.wordpress.url, 'https://contoh.id/artikel-publish/');
    assert.equal(published.wordpress.status, 'publish');
    assert.equal(published.wordpress.slug, 'artikel-publish');
    assert.ok(published.wordpress.publishedAt);
    assert.equal(wpMock.calls.length, 1);
    const call = wpMock.calls[0];
    assert.equal(call.method, 'POST');
    assert.equal(call.url, 'https://contoh.id/wp-json/wp/v2/posts');
    assert.equal(call.headers.Authorization, 'Basic ' + Buffer.from(`editor:${wpSecret}`).toString('base64'));
    const sent = JSON.parse(call.bodyText);
    assert.equal(sent.title, 'Artikel Publish');
    assert.equal(sent.status, 'publish');
    assert.equal(sent.slug, 'artikel-publish');
    assert.equal(sent.excerpt, 'Ringkas publish.');
    assert.match(sent.content, /<p>Isi artikel publish\.<\/p>/);

    const jobAfter = await ctx.runtime.jobs.get(jobId);
    assert.equal(jobAfter.status, 'completed');
    assert.equal(jobAfter.wordpress.postId, 77);
    assert.equal(jobAfter.wordpress.url, 'https://contoh.id/artikel-publish/');
    assert.equal(jobAfter.progress.percent, 100);
    const publishStage = jobAfter.stages.find((stage) => stage.name === 'publish');
    assert.equal(publishStage.status, 'completed');
    assert.equal(publishStage.summary.postId, 77);
    assert.equal(JSON.stringify(jobAfter).includes(wpSecret), false);

    const again = await ctx.runtime.jobs.publishJob(jobId, { mode: 'publish', approved: true });
    assert.equal(again.status, 200);
    assert.equal(again.alreadyPublished, true);
    assert.equal(wpMock.calls.length, 1);

    const job2 = (await ctx.runtime.jobs.createJob({ keyword: 'draft topik', siteId, brief: { model: 'vendor/m' } })).job.id;
    await ctx.runtime.jobs.update(job2, (draft) => { draft.status = 'awaiting-approval'; });
    await ctx.runtime.jobs.saveArtifact(job2, { article: '# Dua\n\nIsi dua.', slug: 'dua' });
    const denied = await ctx.runtime.jobs.publishJob(job2, { mode: 'publish', approved: false });
    assert.equal(denied.status, 403);
    assert.match(denied.error, /persetujuan/);
    assert.equal(wpMock.calls.length, 1);
    assert.equal((await ctx.runtime.jobs.get(job2)).status, 'awaiting-approval');

    wpMock.mode = '401';
    const job3 = (await ctx.runtime.jobs.createJob({ keyword: 'gagal auth', siteId, brief: { model: 'vendor/m' } })).job.id;
    await markJobCompleted(ctx.runtime.jobs, job3);
    await ctx.runtime.jobs.saveArtifact(job3, { article: '# Tiga\n\nIsi tiga.', slug: 'tiga' });
    const failed = await ctx.runtime.jobs.publishJob(job3, { mode: 'draft' });
    assert.equal(failed.status, 502);
    assert.equal(failed.code, 'auth-failed');
    assert.equal(failed.error, 'WordPress HTTP 401');
    const job3After = await ctx.runtime.jobs.get(job3);
    assert.equal(job3After.status, 'failed');
    assert.equal(job3After.wordpress, null);
    assert.equal(job3After.error, 'WordPress HTTP 401');
    assert.equal(JSON.stringify(job3After).includes(wpSecret), false);

    wpMock.mode = 'network';
    const job4 = (await ctx.runtime.jobs.createJob({ keyword: 'gagal jaringan', siteId, brief: { model: 'vendor/m' } })).job.id;
    await markJobCompleted(ctx.runtime.jobs, job4);
    await ctx.runtime.jobs.saveArtifact(job4, { article: '# Empat\n\nIsi empat.', slug: 'empat' });
    const uncertain = await ctx.runtime.jobs.publishJob(job4, { mode: 'draft' });
    assert.equal(uncertain.status, 502);
    assert.equal(uncertain.code, 'needs-reconcile');
    assert.equal(uncertain.error.includes(wpSecret), false);
    const job4After = await ctx.runtime.jobs.get(job4);
    assert.equal(job4After.status, 'needs-reconcile');
    assert.equal(job4After.wordpress, null);
    assert.equal(JSON.stringify(job4After).includes(wpSecret), false);

    const joinedLogs = logs.join('\n');
    assert.equal(joinedLogs.includes(wpSecret), false);
    assert.equal(joinedLogs.includes(siteSecret), false);
  } finally {
    restoreConsole();
    await ctx.cleanup();
  }
});

/* ===================== 3. Job queue ===================== */

test('P4 jobs: API creates batches with skipped empty items and cancels an entire batch', async () => {
  const ctx = await runtimeApi();
  try {
    ctx.runtime.jobs.stop();
    const created = await apiCall('POST', '/api/jobs', {
      items: [{ keyword: 'satu' }, { keyword: 'dua' }, { keyword: '' }],
      brief: { model: 'vendor/m', words: 200, lang: 'id' },
    });
    assert.equal(created.status, 201);
    assert.equal(created.data.created, 2);
    assert.equal(created.data.total, 3);
    assert.equal(created.data.skipped.length, 1);
    assert.equal(created.data.skipped[0].reason, 'kosong');
    assert.equal(created.data.jobs.length, 2);
    assert.equal(created.data.jobs.every((job) => job.status === 'pending' && job.batchId === created.data.batchId), true);

    const listed = await apiCall('GET', `/api/jobs?batchId=${encodeURIComponent(created.data.batchId)}`);
    assert.equal(listed.status, 200);
    assert.equal(listed.data.total, 2);
    assert.equal(listed.data.jobs.every((job) => job.status === 'pending'), true);

    const cancelled = await apiCall('POST', `/api/jobs/batch/${encodeURIComponent(created.data.batchId)}/cancel`);
    assert.equal(cancelled.status, 202);
    assert.equal(cancelled.data.cancelled.length, 2);
    assert.equal(cancelled.data.cancelled.every((item) => item.status === 202), true);

    const after = await apiCall('GET', `/api/jobs?batchId=${encodeURIComponent(created.data.batchId)}`);
    assert.equal(after.data.jobs.every((job) => job.status === 'cancelled'), true);

    const detail = await apiCall('GET', `/api/jobs/${created.data.jobs[0].id}`);
    assert.equal(detail.status, 200);
    assert.equal(detail.data.job.status, 'cancelled');
    assert.ok(Array.isArray(detail.data.job.stages));
  } finally {
    await ctx.cleanup();
  }
});

test('P4 jobs: status transitions pending -> running -> completed with observable progress', async () => {
  const dir = await makeTempDir();
  let release = null;
  let signalStarted = null;
  const started = new Promise((resolve) => { signalStarted = resolve; });
  const gate = new Promise((resolve) => { release = resolve; });
  const { queue } = await makeQueue(dir, {
    runGenerate: async (job, ctx) => {
      await ctx.progress(50, 'setengah jalan');
      signalStarted();
      await gate;
      await ctx.setStage('generate', { status: 'completed', finishedAt: new Date().toISOString() });
      return { article: '# A', percent: 100, message: 'selesai' };
    },
  });
  try {
    const created = await queue.createJob({ keyword: 'transisi', brief: { model: 'vendor/m' } });
    assert.equal(created.status, 201);
    assert.equal(created.job.status, 'pending');
    await started;
    const running = await queue.get(created.job.id);
    assert.equal(running.status, 'running');
    assert.equal(running.attempts, 1);
    assert.deepEqual(running.progress, { percent: 50, message: 'setengah jalan' });
    assert.equal(running.stage, 'generate');
    release();
    await waitFor(async () => (await queue.get(created.job.id)).status === 'completed', 'job completed');
    const done = await queue.get(created.job.id);
    assert.equal(done.status, 'completed');
    assert.equal(done.progress.percent, 100);
    assert.equal(done.progress.message, 'selesai');
    assert.equal(done.stage, 'done');
    assert.equal(done.attempts, 1);
    assert.ok(done.startedAt);
    assert.ok(done.finishedAt);
    assert.equal(done.stages.find((stage) => stage.name === 'generate').status, 'completed');
  } finally {
    if (release) release();
    queue.stop();
    await rmDir(dir);
  }
});

test('P4 jobs: JOB_CONCURRENCY caps simultaneous runners', async () => {
  const dir = await makeTempDir();
  const restore = applyEnv({ JOB_CONCURRENCY: '2' });
  let active = 0;
  let maxActive = 0;
  const { queue } = await makeQueue(dir, {
    runGenerate: async () => {
      active++;
      maxActive = Math.max(maxActive, active);
      await sleep(200);
      active--;
      return { article: '# OK', percent: 100, message: 'ok' };
    },
  });
  try {
    assert.equal(queue.concurrency, 2);
    const batch = await queue.createBatch({ items: ['a', 'b', 'c', 'd', 'e'], brief: { model: 'vendor/m' } });
    assert.equal(batch.status, 201);
    assert.equal(batch.jobs.length, 5);
    await waitFor(async () => {
      const listed = await queue.list({ limit: 20 });
      return listed.jobs.length === 5 && listed.jobs.every((job) => job.status === 'completed');
    }, 'all batch jobs completed');
    assert.equal(maxActive, 2);
    assert.ok(maxActive <= queue.concurrency);
    const listed = await queue.list({ limit: 20 });
    assert.equal(listed.jobs.every((job) => job.attempts === 1 && job.progress.percent === 100 && job.stage === 'done'), true);
  } finally {
    queue.stop();
    restore();
    await rmDir(dir);
  }
});

test('P4 jobs: failed jobs record safe errors, retry until completed, and respect maxAttempts', async () => {
  const dir = await makeTempDir();
  let calls = 0;
  const { queue } = await makeQueue(dir, {
    runGenerate: async (job) => {
      calls++;
      if (job.keyword === 'batas') throw new Error('gagal batas');
      if (job.keyword === 'retry' && calls === 1) throw new Error('gagal sementara');
      return { article: '# OK', percent: 100, message: 'ok' };
    },
  });
  try {
    const created = await queue.createJob({ keyword: 'retry', brief: { model: 'vendor/m' } });
    const id = created.job.id;
    await waitFor(async () => (await queue.get(id)).status === 'failed', 'job failed');
    const failed = await queue.get(id);
    assert.equal(failed.attempts, 1);
    assert.equal(failed.error, 'gagal sementara');
    assert.equal(failed.status, 'failed');
    assert.equal(calls, 1);

    const retried = await queue.retry(id);
    assert.equal(retried.status, 202);
    assert.equal(retried.job.status, 'pending');
    await waitFor(async () => (await queue.get(id)).status === 'completed', 'job completed after retries');
    const done = await queue.get(id);
    assert.equal(done.attempts, 2);
    assert.equal(done.error, '');
    assert.equal(calls, 2);

    const retryCompleted = await queue.retry(id);
    assert.equal(retryCompleted.status, 409);

    const limited = await queue.createJob({ keyword: 'batas', brief: { model: 'vendor/m' }, maxAttempts: 1 });
    const limitedId = limited.job.id;
    await waitFor(async () => (await queue.get(limitedId)).status === 'failed', 'limited job failed');
    const limitedAfter = await queue.get(limitedId);
    assert.equal(limitedAfter.attempts, 1);
    const limitedRetry = await queue.retry(limitedId);
    assert.equal(limitedRetry.status, 409);
    assert.match(limitedRetry.error, /Batas percobaan/);
  } finally {
    queue.stop();
    await rmDir(dir);
  }
});

test('P4 jobs: cancel aborts a running job and rejects completed jobs', async () => {
  const dir = await makeTempDir();
  let aborted = false;
  const { queue } = await makeQueue(dir, {
    runGenerate: async (job, ctx) => {
      await ctx.setStage('generate', { status: 'running', startedAt: new Date().toISOString() });
      await new Promise((resolve, reject) => {
        if (ctx.signal.aborted) {
          aborted = true;
          reject(Object.assign(new Error('Dibatalkan.'), { code: 'aborted' }));
          return;
        }
        ctx.signal.addEventListener('abort', () => {
          aborted = true;
          reject(Object.assign(new Error('Dibatalkan.'), { code: 'aborted' }));
        }, { once: true });
      });
      return { article: '# Tidak', percent: 100, message: 'ok' };
    },
  });
  try {
    const created = await queue.createJob({ keyword: 'batal', brief: { model: 'vendor/m' } });
    const id = created.job.id;
    await waitFor(async () => (await queue.get(id)).status === 'running', 'job running');
    const cancelled = await queue.cancel(id);
    assert.equal(cancelled.status, 202);
    assert.equal(cancelled.job.cancelRequested, true);
    await waitFor(async () => (await queue.get(id)).status === 'cancelled', 'job cancelled');
    const jobAfter = await queue.get(id);
    assert.equal(jobAfter.status, 'cancelled');
    assert.equal(jobAfter.error, '');
    assert.equal(aborted, true);

    queue.deps.runGenerate = async () => ({ article: '# OK', percent: 100, message: 'ok' });
    const doneCreated = await queue.createJob({ keyword: 'selesai', brief: { model: 'vendor/m' } });
    const doneId = doneCreated.job.id;
    await waitFor(async () => (await queue.get(doneId)).status === 'completed', 'second job completed');
    const rejectCompleted = await queue.cancel(doneId);
    assert.equal(rejectCompleted.status, 409);
  } finally {
    queue.stop();
    await rmDir(dir);
  }
});

test('P4 jobs: new Phase4Runtime reloads jobs and schedules from DATA_DIR and recovers orphaned states', async () => {
  const dir = await makeTempDir();
  const rt1 = new Phase4Runtime({ dataDir: dir });
  try {
    await rt1.init();
    rt1.jobs.stop();
    const orphan = (await rt1.jobs.createJob({ keyword: 'orphan', brief: { model: 'vendor/m' } })).job.id;
    const withAttempt = (await rt1.jobs.createJob({ keyword: 'attempt', brief: { model: 'vendor/m' } })).job.id;
    const publishing = (await rt1.jobs.createJob({ keyword: 'publishing', brief: { model: 'vendor/m' } })).job.id;
    const exhausted = (await rt1.jobs.createJob({ keyword: 'exhausted', brief: { model: 'vendor/m' }, maxAttempts: 1 })).job.id;
    const scheduleResult = await rt1.scheduler.create({
      jobId: orphan, siteId: 'site_x', localDateTime: '2099-12-20T09:00', timeZone: 'Asia/Jakarta',
    });
    assert.equal(scheduleResult.status, 201);
    const scheduleId = scheduleResult.schedule.id;

    const jobsPath = path.join(dir, 'jobs.json');
    const data = JSON.parse(await fsp.readFile(jobsPath, 'utf8'));
    const find = (id) => data.jobs.find((job) => job.id === id);
    Object.assign(find(orphan), { status: 'running', attempts: 1, maxAttempts: 3, publishAttempt: null, wordpress: null });
    Object.assign(find(withAttempt), { status: 'running', attempts: 1, maxAttempts: 3, publishAttempt: { siteId: 'site_x', slug: 'x' }, wordpress: null });
    Object.assign(find(publishing), { status: 'publishing', attempts: 1, maxAttempts: 3, wordpress: null });
    Object.assign(find(exhausted), { status: 'running', attempts: 1, maxAttempts: 1, publishAttempt: null, wordpress: null });
    await fsp.writeFile(jobsPath, JSON.stringify(data, null, 2));
    rt1.stopTimers();

    const rt2 = new Phase4Runtime({ dataDir: dir });
    try {
      await rt2.init();
      assert.equal((await rt2.jobs.get(orphan)).status, 'pending');
      assert.equal((await rt2.jobs.get(withAttempt)).status, 'needs-reconcile');
      assert.equal((await rt2.jobs.get(publishing)).status, 'needs-reconcile');
      assert.equal((await rt2.jobs.get(exhausted)).status, 'failed');
      const schedules = await rt2.scheduler.list();
      assert.equal(schedules.schedules.length, 1);
      assert.equal(schedules.schedules[0].id, scheduleId);
      assert.equal(schedules.schedules[0].status, 'scheduled');
      assert.equal(schedules.schedules[0].timeZone, 'Asia/Jakarta');
      assert.equal(schedules.schedules[0].scheduledFor, '2099-12-20T02:00:00.000Z');
    } finally {
      rt2.stopTimers();
    }
  } finally {
    rt1.stopTimers();
    await rmDir(dir);
  }
});

/* ===================== 4. Scheduler ===================== */

test('P4 scheduler: timezone conversion, invalid zones, DST gaps, and ambiguous local times', () => {
  const jakarta = lib.scheduler.zonedLocalToUtc('2026-12-20T09:00', 'Asia/Jakarta');
  assert.equal(jakarta.error, undefined);
  assert.equal(jakarta.scheduledFor, '2026-12-20T02:00:00.000Z');
  assert.equal(jakarta.ambiguous, false);
  assert.equal(jakarta.timeZone, 'Asia/Jakarta');
  assert.equal(jakarta.offsetMinutes, 420);

  const defaultZone = lib.scheduler.zonedLocalToUtc('2026-12-20T09:00');
  assert.equal(defaultZone.scheduledFor, '2026-12-20T02:00:00.000Z');

  const newYorkWinter = lib.scheduler.zonedLocalToUtc('2026-12-20T09:00', 'America/New_York');
  assert.equal(newYorkWinter.scheduledFor, '2026-12-20T14:00:00.000Z');
  assert.equal(newYorkWinter.ambiguous, false);
  assert.equal(newYorkWinter.offsetMinutes, -300);

  const unknownZone = lib.scheduler.zonedLocalToUtc('2026-12-20T09:00', 'Mars/Olympus');
  assert.match(unknownZone.error, /tidak dikenal/);

  const badFormat = lib.scheduler.zonedLocalToUtc('20-12-2026', 'Asia/Jakarta');
  assert.match(badFormat.error, /Format waktu lokal/);

  const dstGap = lib.scheduler.zonedLocalToUtc('2026-03-08T02:30', 'America/New_York');
  assert.match(dstGap.error, /DST/);

  const ambiguous = lib.scheduler.zonedLocalToUtc('2026-11-01T01:30', 'America/New_York');
  assert.equal(ambiguous.error, undefined);
  assert.equal(ambiguous.ambiguous, true);
  assert.equal(ambiguous.scheduledFor, '2026-11-01T05:30:00.000Z');

  const restore = applyEnv({ AUTO_PUBLISH_ENABLED: undefined });
  try {
    assert.equal(lib.scheduler.autoPublishEnabled(), false);
    process.env.AUTO_PUBLISH_ENABLED = 'true';
    assert.equal(lib.scheduler.autoPublishEnabled(), true);
    process.env.AUTO_PUBLISH_ENABLED = 'false';
    assert.equal(lib.scheduler.autoPublishEnabled(), false);
  } finally {
    restore();
  }
});

test('P4 scheduler: API defaults to Asia/Jakarta, validates input, reschedules, and cancels', async () => {
  const ctx = await runtimeApi();
  try {
    ctx.runtime.jobs.stop();
    const jobResult = await ctx.runtime.jobs.createJob({ keyword: 'jadwal api', siteId: 'site_jadwal', brief: { model: 'vendor/m' } });
    const jobId = jobResult.job.id;

    const created = await apiCall('POST', '/api/schedules', {
      jobId, siteId: 'site_jadwal', localDateTime: '2099-12-20T09:00',
    });
    assert.equal(created.status, 201);
    assert.equal(created.data.ambiguous, false);
    const schedule = created.data.schedule;
    assert.equal(schedule.timeZone, 'Asia/Jakarta');
    assert.equal(schedule.scheduledFor, '2099-12-20T02:00:00.000Z');
    assert.equal(schedule.status, 'scheduled');
    assert.equal(schedule.autoPublish, false);

    const listed = await apiCall('GET', '/api/schedules');
    assert.equal(listed.status, 200);
    assert.equal(listed.data.schedules.length, 1);
    assert.equal(listed.data.nextDue, null);

    const badZone = await apiCall('POST', '/api/schedules', {
      jobId, siteId: 'site_jadwal', localDateTime: '2099-12-20T09:00', timeZone: 'Mars/Phobos',
    });
    assert.equal(badZone.status, 400);
    assert.match(badZone.data.error, /tidak dikenal/);

    const gap = await apiCall('POST', '/api/schedules', {
      jobId, siteId: 'site_jadwal', localDateTime: '2026-03-08T02:30', timeZone: 'America/New_York',
    });
    assert.equal(gap.status, 400);
    assert.match(gap.data.error, /DST/);

    const ambiguous = await apiCall('POST', '/api/schedules', {
      jobId, siteId: 'site_jadwal', localDateTime: '2026-11-01T01:30', timeZone: 'America/New_York',
    });
    assert.equal(ambiguous.status, 201);
    assert.equal(ambiguous.data.ambiguous, true);
    assert.equal(ambiguous.data.schedule.ambiguous, true);
    assert.equal(ambiguous.data.schedule.scheduledFor, '2026-11-01T05:30:00.000Z');

    const rescheduled = await apiCall('PATCH', `/api/schedules/${schedule.id}`, {
      localDateTime: '2099-12-21T10:00', timeZone: 'Asia/Jakarta',
    });
    assert.equal(rescheduled.status, 200);
    assert.equal(rescheduled.data.schedule.scheduledFor, '2099-12-21T03:00:00.000Z');
    assert.equal(rescheduled.data.ambiguous, false);

    const badReschedule = await apiCall('PATCH', `/api/schedules/${schedule.id}`, { timeZone: 'Mars/Phobos' });
    assert.equal(badReschedule.status, 400);

    const cancelled = await apiCall('POST', `/api/schedules/${schedule.id}/cancel`);
    assert.equal(cancelled.status, 200);
    assert.equal(cancelled.data.schedule.status, 'cancelled');

    const rescheduleCancelled = await apiCall('PATCH', `/api/schedules/${schedule.id}`, { localDateTime: '2099-12-22T10:00' });
    assert.equal(rescheduleCancelled.status, 409);
    const cancelAgain = await apiCall('POST', `/api/schedules/${schedule.id}/cancel`);
    assert.equal(cancelAgain.status, 409);

    const unknownJob = await apiCall('POST', '/api/schedules', {
      jobId: 'job_tidak_ada', siteId: 'site_jadwal', localDateTime: '2099-12-20T09:00',
    });
    assert.equal(unknownJob.status, 404);
    const missingJob = await apiCall('POST', '/api/schedules', { siteId: 'site_jadwal', localDateTime: '2099-12-20T09:00' });
    assert.equal(missingJob.status, 400);
  } finally {
    await ctx.cleanup();
  }
});

test('P4 scheduler: tick waits for approval by default and auto-publish needs env, autoPublish, and completed job', async () => {
  const dir = await makeTempDir();
  const restoreBase = applyEnv({ AUTO_PUBLISH_ENABLED: undefined });
  let restoreAuto = null;
  let postCounter = 500;
  const wpMock = createWpFetch((record) => {
    const body = JSON.parse(record.bodyText);
    postCounter++;
    return { id: postCounter, link: `https://contoh.id/post-${postCounter}/`, status: body.status, slug: body.slug };
  });
  const { store, queue } = await makeQueue(dir, { runGenerate: async () => ({ article: '# OK' }) });
  queue.stop();
  const sites = {
    getWithPassword: async (id) => ({ id, url: 'https://contoh.id', username: 'editor', appPasswordPlain: 'wp-secret-scheduler' }),
  };
  const scheduler = new lib.scheduler.Scheduler({
    store, jobs: queue, deps: { sites, publishArticle: lib.wordpress.publishArticle, fetch: wpMock },
  });
  try {
    await scheduler.init();
    const job1 = await addCompletedJob(queue, 'Topik Satu');
    const s1 = (await scheduler.create({
      jobId: job1, siteId: 'site_1', localDateTime: '2099-01-02T09:00', timeZone: 'Asia/Jakarta', autoPublish: false,
    })).schedule;
    assert.equal(s1.scheduledFor, '2099-01-02T02:00:00.000Z');

    await scheduler.tick(Date.parse('2099-01-02T01:59:59.000Z'));
    assert.equal((await scheduler.get(s1.id)).status, 'scheduled');
    assert.equal(wpMock.calls.length, 0);

    await scheduler.tick(Date.parse('2099-01-02T02:00:00.000Z'));
    const s1Due = await scheduler.get(s1.id);
    assert.equal(s1Due.status, 'awaiting-approval');
    assert.match(s1Due.error, /auto-publish nonaktif/);
    assert.equal(wpMock.calls.length, 0);

    restoreAuto = applyEnv({ AUTO_PUBLISH_ENABLED: 'true' });
    const s2 = (await scheduler.create({
      jobId: job1, siteId: 'site_1', localDateTime: '2099-01-03T09:00', timeZone: 'Asia/Jakarta', autoPublish: true,
    })).schedule;
    await scheduler.tick(Date.parse('2099-01-03T02:00:00.000Z'));
    const s2After = await scheduler.get(s2.id);
    assert.equal(s2After.status, 'published');
    assert.equal(s2After.wordpressPostId, 501);
    assert.equal(s2After.wordpressUrl, 'https://contoh.id/post-501/');
    assert.equal(wpMock.calls.length, 1);
    const firstCall = wpMock.calls[0];
    assert.equal(firstCall.method, 'POST');
    assert.equal(firstCall.url, 'https://contoh.id/wp-json/wp/v2/posts');
    assert.equal(firstCall.headers.Authorization, 'Basic ' + Buffer.from('editor:wp-secret-scheduler').toString('base64'));
    const firstBody = JSON.parse(firstCall.bodyText);
    assert.equal(firstBody.status, 'publish');
    assert.equal(firstBody.slug, 'topik-satu');
    const job1After = await queue.get(job1);
    assert.equal(job1After.wordpress.postId, 501);
    assert.equal(job1After.status, 'completed');

    await scheduler.tick(Date.parse('2099-01-03T02:00:00.000Z'));
    assert.equal(wpMock.calls.length, 1);

    const job2 = await addCompletedJob(queue, 'Topik Dua');
    const s3 = (await scheduler.create({
      jobId: job2, siteId: 'site_1', localDateTime: '2099-01-04T09:00', timeZone: 'Asia/Jakarta', autoPublish: true,
    })).schedule;
    await Promise.all([
      scheduler.tick(Date.parse('2099-01-04T02:00:00.000Z')),
      scheduler.tick(Date.parse('2099-01-04T02:00:00.000Z')),
    ]);
    assert.equal(wpMock.calls.length, 2);
    assert.equal((await scheduler.get(s3.id)).status, 'published');

    const job3 = await addCompletedJob(queue, 'Topik Tiga');
    const s4 = (await scheduler.create({
      jobId: job3, siteId: 'site_1', localDateTime: '2099-01-05T09:00', timeZone: 'Asia/Jakarta', autoPublish: false,
    })).schedule;
    await scheduler.tick(Date.parse('2099-01-05T02:00:00.000Z'));
    assert.equal((await scheduler.get(s4.id)).status, 'awaiting-approval');
    assert.equal(wpMock.calls.length, 2);

    const job4 = await addCompletedJob(queue, 'Topik Empat');
    const s5 = (await scheduler.create({
      jobId: job4, siteId: 'site_1', localDateTime: '2099-01-06T09:00', timeZone: 'Asia/Jakarta', autoPublish: false,
    })).schedule;
    await scheduler.tick(Date.parse('2099-01-06T02:00:00.000Z'));
    assert.equal((await scheduler.get(s5.id)).status, 'awaiting-approval');

    const denied = await scheduler.approve(s5.id, { mode: 'publish', approved: false });
    assert.equal(denied.status, 403);
    assert.match(denied.error, /persetujuan/);
    assert.equal(wpMock.calls.length, 2);
    assert.equal((await scheduler.get(s5.id)).status, 'awaiting-approval');

    const approved = await scheduler.approve(s5.id, { mode: 'publish', approved: true });
    assert.equal(approved.status, 200);
    assert.ok(approved.wordpress);
    assert.equal(wpMock.calls.length, 3);
    assert.equal((await scheduler.get(s5.id)).status, 'published');
  } finally {
    if (restoreAuto) restoreAuto();
    restoreBase();
    scheduler.stop();
    queue.stop();
    await rmDir(dir);
  }
});

test('P4 scheduler: publish-now publishes once and restart reconciliation avoids double publish', async () => {
  const dir = await makeTempDir();
  const restore = applyEnv({ AUTO_PUBLISH_ENABLED: undefined });
  let postCounter = 700;
  const wpMock = createWpFetch((record) => {
    const body = JSON.parse(record.bodyText);
    postCounter++;
    return { id: postCounter, link: `https://contoh.id/post-${postCounter}/`, status: body.status, slug: body.slug };
  });
  const { store, queue } = await makeQueue(dir, { runGenerate: async () => ({ article: '# OK' }) });
  queue.stop();
  try {
    const jobId = await addCompletedJob(queue, 'Publikasi Sekarang');
    const sites = {
      getWithPassword: async (id) => ({ id, url: 'https://contoh.id', username: 'editor', appPasswordPlain: 'wp-secret-now' }),
    };
    const scheduler = new lib.scheduler.Scheduler({
      store, jobs: queue, deps: { sites, publishArticle: lib.wordpress.publishArticle, fetch: wpMock },
    });
    await scheduler.init();
    const schedule = (await scheduler.create({
      jobId, siteId: 'site_1', localDateTime: '2099-02-02T09:00', timeZone: 'Asia/Jakarta', autoPublish: false,
    })).schedule;

    const published = await scheduler.publishNow(schedule.id, { mode: 'draft' });
    assert.equal(published.status, 200);
    assert.ok(published.wordpress);
    assert.equal(published.wordpress.status, 'draft');
    assert.equal(published.schedule.status, 'published');
    assert.equal(published.schedule.wordpressPostId, published.wordpress.postId);
    assert.equal(published.schedule.wordpressUrl, published.wordpress.url);
    assert.equal(wpMock.calls.length, 1);
    const sent = JSON.parse(wpMock.calls[0].bodyText);
    assert.equal(sent.status, 'draft');
    assert.equal(sent.slug, 'publikasi-sekarang');
    const jobAfter = await queue.get(jobId);
    assert.equal(jobAfter.wordpress.postId, published.wordpress.postId);
    assert.equal(jobAfter.status, 'completed');

    const second = await scheduler.publishNow(schedule.id, { mode: 'draft' });
    assert.equal(second.status, 409);
    assert.equal(wpMock.calls.length, 1);

    const store2 = new lib.store.JsonStore({ dataDir: dir });
    await store2.init();
    await store2.save('schedules.json', {
      version: 1,
      updatedAt: '',
      schedules: [
        {
          id: 'sch_restart', jobId, siteId: 'site_1', localDateTime: '2099-03-01T09:00', timeZone: 'Asia/Jakarta',
          scheduledFor: '2099-03-01T02:00:00.000Z', status: 'publishing', autoPublish: false, wordpressPostId: null,
          wordpressUrl: '', createdAt: '', updatedAt: '', lastRunAt: '', attempts: 1, error: '',
        },
        {
          id: 'sch_restart_done', jobId, siteId: 'site_1', localDateTime: '2099-03-01T09:00', timeZone: 'Asia/Jakarta',
          scheduledFor: '2099-03-01T02:00:00.000Z', status: 'publishing', autoPublish: false, wordpressPostId: 55,
          wordpressUrl: 'https://contoh.id/p/55', createdAt: '', updatedAt: '', lastRunAt: '', attempts: 1, error: '',
        },
      ],
    });
    const restarted = new lib.scheduler.Scheduler({ store: store2 });
    await restarted.init();
    const unresolved = await restarted.get('sch_restart');
    assert.equal(unresolved.status, 'needs-reconcile');
    assert.match(unresolved.error, /terhenti saat publish/i);
    const settled = await restarted.get('sch_restart_done');
    assert.equal(settled.status, 'published');
    assert.equal(settled.wordpressPostId, 55);
    assert.equal(settled.error, '');
  } finally {
    queue.stop();
    restore();
    await rmDir(dir);
  }
});

/* ===================== 5. Token and cost ===================== */

test('P4 tokens: provider usage is recorded only when reported and omitted usage stays null', async () => {
  const articleText = '# Artikel Token\n\nIsi artikel token uji.\n\nEXCERPT: Ringkas token.';
  const withUsage = createRouterFetch(articleText, { prompt_tokens: 10, completion_tokens: 20, total_tokens: 30 });
  const ctx = await directRuntime({ fetch: withUsage });
  try {
    const job1 = (await ctx.runtime.jobs.createJob({
      keyword: 'token usage', siteId: 'site_token',
      brief: { model: 'vendor/m', lang: 'id', words: 200, tone: 'netral', angle: 'praktis', articleFormat: 'excerpt', enforce: true },
    })).job;
    await waitFor(async () => {
      const current = await ctx.runtime.jobs.get(job1.id);
      return current && ['completed', 'failed'].includes(current.status) && current;
    }, 'token job 1 finished');
    const job1After = await ctx.runtime.jobs.get(job1.id);
    assert.equal(job1After.status, 'completed', job1After.error);
    const artifact1 = await ctx.runtime.jobs.artifact(job1.id);
    assert.ok(artifact1.article.includes('Artikel Token'));
    assert.equal(artifact1.usage.usageAvailable, true);
    assert.equal(artifact1.usage.inputTokens, 10);
    assert.equal(artifact1.usage.outputTokens, 20);
    assert.equal(artifact1.usage.totalTokens, 30);
    assert.equal(withUsage.calls.length, 1);
    assert.equal(withUsage.calls[0].url, 'https://9router.artupski.com/v1/chat/completions');

    const from = new Date(Date.now() - 3600_000).toISOString();
    const to = new Date(Date.now() + 3600_000).toISOString();
    const summary1 = await ctx.runtime.tokens.summarizeUsage({ jobId: job1.id, from, to });
    assert.equal(summary1.totals.calls, 1);
    assert.equal(summary1.totals.usageAvailableCalls, 1);
    assert.equal(summary1.totals.usageUnavailableCalls, 0);
    assert.equal(summary1.totals.inputTokens, 10);
    assert.equal(summary1.totals.outputTokens, 20);
    assert.equal(summary1.totals.totalTokens, 30);
    assert.equal(summary1.totals.cost, 0);
    assert.equal(summary1.totals.pricedCalls, 0);
    assert.equal(summary1.totals.unpricedCalls, 1);

    const entries1 = await ctx.runtime.tokens.listEntries({ from, to });
    const entry1 = entries1.find((entry) => entry.jobId === job1.id);
    assert.ok(entry1);
    assert.equal(entry1.provider, 'vendor');
    assert.equal(entry1.model, 'vendor/m');
    assert.equal(entry1.action, 'generate');
    assert.equal(entry1.batchId, job1.batchId);
    assert.equal(entry1.siteId, 'site_token');
    assert.equal(entry1.inputTokens, 10);
    assert.equal(entry1.outputTokens, 20);
    assert.equal(entry1.totalTokens, 30);
    assert.equal(entry1.usageAvailable, true);
    assert.equal(entry1.cost, null);
    assert.equal(entry1.priced, false);

    const noUsage = createRouterFetch(articleText, null);
    ctx.runtime.deps.fetch = noUsage;
    ctx.runtime.jobs.deps.fetch = noUsage;
    const job2 = (await ctx.runtime.jobs.createJob({
      keyword: 'token kosong', siteId: 'site_token',
      brief: { model: 'vendor/m', lang: 'id', words: 200, tone: 'netral', angle: 'praktis', articleFormat: 'excerpt', enforce: true },
    })).job;
    await waitFor(async () => {
      const current = await ctx.runtime.jobs.get(job2.id);
      return current && ['completed', 'failed'].includes(current.status) && current;
    }, 'token job 2 finished');
    const job2After = await ctx.runtime.jobs.get(job2.id);
    assert.equal(job2After.status, 'completed', job2After.error);
    const artifact2 = await ctx.runtime.jobs.artifact(job2.id);
    assert.equal(artifact2.usage.usageAvailable, false);
    assert.equal(artifact2.usage.inputTokens, null);
    assert.equal(artifact2.usage.outputTokens, null);
    assert.equal(artifact2.usage.totalTokens, null);

    const summary2 = await ctx.runtime.tokens.summarizeUsage({ jobId: job2.id, from, to: new Date(Date.now() + 3600_000).toISOString() });
    assert.equal(summary2.totals.calls, 1);
    assert.equal(summary2.totals.usageAvailableCalls, 0);
    assert.equal(summary2.totals.usageUnavailableCalls, 1);
    assert.equal(summary2.totals.inputTokens, null);
    assert.equal(summary2.totals.outputTokens, null);
    assert.equal(summary2.totals.totalTokens, null);
    assert.equal(summary2.totals.cost, 0);
    assert.equal(summary2.totals.pricedCalls, 0);
    assert.equal(summary2.totals.unpricedCalls, 1);

    const entries2 = await ctx.runtime.tokens.listEntries({ from, to: new Date(Date.now() + 3600_000).toISOString() });
    const entry2 = entries2.find((entry) => entry.jobId === job2.id);
    assert.ok(entry2);
    assert.equal(entry2.inputTokens, null);
    assert.equal(entry2.outputTokens, null);
    assert.equal(entry2.totalTokens, null);
    assert.equal(entry2.usageAvailable, false);
    assert.equal(entry2.cost, null);
    assert.equal(entry2.priced, false);

    assert.deepEqual(lib.tokens.extractUsage({}), { inputTokens: null, outputTokens: null, totalTokens: null, usageAvailable: false });
    assert.deepEqual(lib.tokens.extractUsage({ usage: { prompt_tokens: 5, completion_tokens: 7 } }), { inputTokens: 5, outputTokens: 7, totalTokens: 12, usageAvailable: true });
    assert.deepEqual(lib.tokens.extractUsage({ inputTokens: 0, outputTokens: 0, totalTokens: 0, usageAvailable: true }), { inputTokens: 0, outputTokens: 0, totalTokens: 0, usageAvailable: true });
    assert.equal(lib.tokens.deriveProvider('vendor/m'), 'vendor');
    assert.equal(lib.tokens.deriveProvider('plain-model'), 'router');
  } finally {
    await ctx.cleanup();
  }
});

test('P4 tokens: pricing validation via API, cost computation, and usage summaries by job and grouping', async () => {
  const ctx = await runtimeApi();
  try {
    const badNegative = await apiCall('PUT', '/api/pricing', {
      currency: 'USD', entries: [{ provider: 'vendor', model: 'vendor/m', inputPer1M: -1, outputPer1M: 2 }],
    });
    assert.equal(badNegative.status, 400);
    assert.match(badNegative.data.error, /non-negatif/);
    const badShape = await apiCall('PUT', '/api/pricing', { entries: 'nope' });
    assert.equal(badShape.status, 400);
    const badModel = await apiCall('PUT', '/api/pricing', { entries: [{ provider: 'v', inputPer1M: 1, outputPer1M: 1 }] });
    assert.equal(badModel.status, 400);
    assert.match(badModel.data.error, /Model/);

    const initial = await apiCall('GET', '/api/pricing');
    assert.equal(initial.status, 200);
    assert.deepEqual(initial.data.pricing, { version: 1, currency: 'USD', entries: [] });

    const put = await apiCall('PUT', '/api/pricing', {
      currency: 'USD', entries: [{ provider: 'vendor', model: 'vendor/m', inputPer1M: 2, outputPer1M: 4 }],
    });
    assert.equal(put.status, 200);
    assert.deepEqual(put.data.pricing, {
      version: 1, currency: 'USD', entries: [{ provider: 'vendor', model: 'vendor/m', inputPer1M: 2, outputPer1M: 4 }],
    });
    const readBack = await apiCall('GET', '/api/pricing');
    assert.deepEqual(readBack.data.pricing, put.data.pricing);
    const pricingFile = JSON.parse(await fsp.readFile(path.join(ctx.dir, 'pricing.json'), 'utf8'));
    assert.equal(pricingFile.version, 1);
    assert.equal(pricingFile.entries[0].model, 'vendor/m');

    const ledger = ctx.runtime.tokens;
    const now = new Date();
    const at = now.toISOString();
    const e1 = await ledger.recordUsage({
      at, model: 'vendor/m', provider: 'vendor', action: 'generate', jobId: 'job_a', batchId: 'batch_a', siteId: 'site_1',
      usage: { usageAvailable: true, inputTokens: 1000, outputTokens: 2000, totalTokens: 3000 },
    });
    const e2 = await ledger.recordUsage({
      at, model: 'vendor/m', provider: 'vendor', action: 'automation', jobId: 'job_a', batchId: 'batch_a', siteId: 'site_1',
      usage: { usageAvailable: true, inputTokens: 500, outputTokens: 500, totalTokens: 1000 },
    });
    const e3 = await ledger.recordUsage({
      at, model: 'unknown/x', provider: 'unknown', action: 'generate', jobId: 'job_b', batchId: 'batch_b', siteId: 'site_2',
      usage: { usageAvailable: false },
    });
    const e4 = await ledger.recordUsage({
      at, model: 'unpriced/z', provider: 'unpriced', action: 'generate', jobId: 'job_b', batchId: 'batch_b', siteId: 'site_2',
      usage: { usageAvailable: true, inputTokens: 100, outputTokens: 200, totalTokens: 300 },
    });
    assert.equal(e1.cost, 0.01);
    assert.equal(e1.priced, true);
    assert.equal(e1.currency, 'USD');
    assert.equal(e2.cost, 0.003);
    assert.equal(e2.priced, true);
    assert.equal(e3.inputTokens, null);
    assert.equal(e3.outputTokens, null);
    assert.equal(e3.totalTokens, null);
    assert.equal(e3.usageAvailable, false);
    assert.equal(e3.cost, null);
    assert.equal(e3.priced, false);
    assert.equal(e4.cost, null);
    assert.equal(e4.priced, false);
    assert.equal(e4.totalTokens, 300);

    assert.equal(lib.tokens.costFor({
      usageAvailable: true, inputTokens: 1000, outputTokens: 2000, model: 'vendor/m', provider: 'vendor',
    }, put.data.pricing), 0.01);
    assert.equal(lib.tokens.costFor({
      usageAvailable: true, inputTokens: 1000, outputTokens: 2000, model: 'vendor/m', provider: 'vendor',
    }, { entries: [] }), null);
    assert.equal(lib.tokens.costFor({
      usageAvailable: false, inputTokens: null, outputTokens: null, model: 'vendor/m', provider: 'vendor',
    }, put.data.pricing), null);

    const from = new Date(now.getTime() - 3600_000).toISOString();
    const to = new Date(now.getTime() + 3600_000).toISOString();

    const jobA = await ledger.summarizeUsage({ jobId: 'job_a', from, to });
    assert.equal(jobA.totals.calls, 2);
    assert.equal(jobA.totals.usageAvailableCalls, 2);
    assert.equal(jobA.totals.inputTokens, 1500);
    assert.equal(jobA.totals.outputTokens, 2500);
    assert.equal(jobA.totals.totalTokens, 4000);
    assert.equal(jobA.totals.cost, 0.013);
    assert.equal(jobA.totals.pricedCalls, 2);
    assert.equal(jobA.totals.unpricedCalls, 0);

    const jobB = await ledger.summarizeUsage({ jobId: 'job_b', from, to });
    assert.equal(jobB.totals.calls, 2);
    assert.equal(jobB.totals.usageAvailableCalls, 1);
    assert.equal(jobB.totals.usageUnavailableCalls, 1);
    assert.equal(jobB.totals.inputTokens, 100);
    assert.equal(jobB.totals.outputTokens, 200);
    assert.equal(jobB.totals.totalTokens, 300);
    assert.equal(jobB.totals.cost, 0);
    assert.equal(jobB.totals.pricedCalls, 0);
    assert.equal(jobB.totals.unpricedCalls, 2);

    const all = await ledger.summarizeUsage({ from, to });
    assert.equal(all.totals.calls, 4);
    assert.equal(all.totals.usageAvailableCalls, 3);
    assert.equal(all.totals.usageUnavailableCalls, 1);
    assert.equal(all.totals.inputTokens, 1600);
    assert.equal(all.totals.outputTokens, 2700);
    assert.equal(all.totals.totalTokens, 4300);
    assert.equal(all.totals.cost, 0.013);
    assert.equal(all.totals.pricedCalls, 2);
    assert.equal(all.totals.unpricedCalls, 2);
    assert.equal(all.totals.currency, 'USD');
    assert.match(all.note, /bukan nol karangan/);

    const byProvider = await ledger.summarizeUsage({ from, to, groupBy: 'provider' });
    assert.deepEqual(byProvider.groups.map((group) => group.key), ['unknown', 'unpriced', 'vendor']);
    const vendorGroup = byProvider.groups.find((group) => group.key === 'vendor');
    assert.equal(vendorGroup.calls, 2);
    assert.equal(vendorGroup.usageAvailableCalls, 2);
    assert.equal(vendorGroup.inputTokens, 1500);
    assert.equal(vendorGroup.outputTokens, 2500);
    assert.equal(vendorGroup.totalTokens, 4000);
    assert.equal(vendorGroup.cost, 0.013);
    assert.equal(vendorGroup.pricedCalls, 2);

    const byModel = await ledger.summarizeUsage({ from, to, groupBy: 'model' });
    assert.deepEqual(byModel.groups.map((group) => group.key).sort(), ['unknown/x', 'unpriced/z', 'vendor/m']);
    assert.equal(byModel.groups.find((group) => group.key === 'vendor/m').calls, 2);

    const bySite = await ledger.summarizeUsage({ from, to, groupBy: 'site' });
    assert.deepEqual(bySite.groups.map((group) => group.key), ['site_1', 'site_2']);
    assert.equal(bySite.groups.find((group) => group.key === 'site_1').calls, 2);
    assert.equal(bySite.groups.find((group) => group.key === 'site_2').calls, 2);

    const expectedDay = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit',
    }).format(now);
    const byDay = await ledger.summarizeUsage({ from, to, groupBy: 'day', timeZone: 'Asia/Jakarta' });
    assert.equal(byDay.timeZone, 'Asia/Jakarta');
    assert.deepEqual(byDay.groups.map((group) => group.key), [expectedDay]);
    assert.equal(byDay.groups[0].calls, 4);

    const apiSummary = await apiCall('GET', `/api/usage?jobId=job_a&from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&groupBy=model`);
    assert.equal(apiSummary.status, 200);
    assert.equal(apiSummary.data.totals.calls, 2);
    assert.equal(apiSummary.data.groupBy, 'model');
    assert.equal(apiSummary.data.groups.length, 1);
    assert.equal(apiSummary.data.groups[0].key, 'vendor/m');
  } finally {
    await ctx.cleanup();
  }
});

/* ===================== 6. Export ===================== */

test('P4 export: single Markdown, HTML, and JSON preserve SEO metadata with attachment headers', async () => {
  const ctx = await runtimeApi();
  try {
    const input = {
      title: 'Judul SEO',
      markdown: '# Judul SEO\n\nIsi artikel SEO.\n\nEXCERPT: Ringkasan SEO',
      focusKeyword: 'cloud backup',
      slug: 'judul-seo',
      wordpress: { postId: 42, url: 'https://contoh.id/judul-seo' },
    };

    const md = await apiCall('POST', '/api/export', { format: 'md', articles: [input] });
    assert.equal(md.status, 200);
    assert.equal(md.headers['content-type'], 'text/markdown; charset=utf-8');
    assert.equal(md.headers['content-disposition'], 'attachment; filename="judul-seo.md"');
    assert.equal(md.headers['cache-control'], 'no-store');
    assert.match(md.text, /# Judul SEO/);
    assert.match(md.text, /EXCERPT: Ringkasan SEO/);

    const html = await apiCall('POST', '/api/export', { format: 'html', articles: [input] });
    assert.equal(html.status, 200);
    assert.equal(html.headers['content-type'], 'text/html; charset=utf-8');
    assert.equal(html.headers['content-disposition'], 'attachment; filename="judul-seo.html"');
    assert.match(html.text, /<title>Judul SEO<\/title>/);
    assert.match(html.text, /<html lang="id">/);
    assert.match(html.text, /<meta name="description" content="Ringkasan SEO">/);
    assert.match(html.text, /<meta name="keywords" content="cloud backup">/);
    assert.match(html.text, /<link rel="canonical" href="https:\/\/contoh\.id\/judul-seo">/);
    assert.match(html.text, /<h1>Judul SEO<\/h1>/);
    assert.match(html.text, /<p>Isi artikel SEO\.<\/p>/);
    assert.equal(html.text.includes('<script'), false);

    const json = await apiCall('POST', '/api/export', { format: 'json', articles: [input] });
    assert.equal(json.status, 200);
    assert.equal(json.headers['content-type'], 'application/json; charset=utf-8');
    assert.equal(json.headers['content-disposition'], 'attachment; filename="judul-seo.json"');
    assert.equal(json.data.version, 1);
    assert.ok(json.data.exportedAt);
    const article = json.data.articles[0];
    assert.equal(article.title, 'Judul SEO');
    assert.equal(article.excerpt, 'Ringkasan SEO');
    assert.equal(article.slug, 'judul-seo');
    assert.equal(article.seo.focusKeyword, 'cloud backup');
    assert.equal(article.seo.metaDescription, 'Ringkasan SEO');
    assert.deepEqual(article.wordpress, { postId: 42, url: 'https://contoh.id/judul-seo' });
    assert.ok(article.wordCount > 0);
    assert.match(article.html, /<p>Isi artikel SEO\.<\/p>/);

    const badFormat = await apiCall('POST', '/api/export', { format: 'pdf', articles: [input] });
    assert.equal(badFormat.status, 400);
    assert.match(badFormat.data.error, /Format ekspor/);
    const empty = await apiCall('POST', '/api/export', { format: 'json', articles: [] });
    assert.equal(empty.status, 400);
    assert.match(empty.data.error, /Tidak ada artikel/);
    const tooMany = await apiCall('POST', '/api/export', {
      format: 'json', articles: Array.from({ length: 101 }, () => ({ markdown: '# X\n\nIsi' })),
    });
    assert.equal(tooMany.status, 400);
    assert.match(tooMany.data.error, /100/);
    assert.equal(lib.exporter.exportArticle(input, 'pdf').status, 400);
  } finally {
    await ctx.cleanup();
  }
});

test('P4 export: HTML escaping blocks malicious title/content and batch exports combine articles', async () => {
  const ctx = await runtimeApi();
  try {
    const maliciousTitle = '<script>alert("x")</script> & Uji';
    const maliciousMarkdown = '# Judul\n\nIsi <img src=x onerror=alert(1)> dan <script>bad()</script>.';
    const single = lib.exporter.exportArticle({
      title: maliciousTitle,
      markdown: maliciousMarkdown,
      focusKeyword: 'kata "kunci" <x>',
      slug: 'jahat',
      excerpt: 'Ringkas "jahat" <b>',
    }, 'html');
    const E = {
      amp: String.fromCharCode(38) + 'amp;',
      lt: String.fromCharCode(38) + 'lt;',
      gt: String.fromCharCode(38) + 'gt;',
      quot: String.fromCharCode(38) + 'quot;',
      apos: String.fromCharCode(38) + '#39;',
    };
    assert.equal(single.status, 200);
    assert.equal(single.content.includes('<script>alert'), false);
    assert.equal(single.content.includes('<script>bad'), false);
    assert.equal(single.content.includes('<img src=x onerror'), false);
    assert.ok(single.content.includes(`${E.lt}script${E.gt}alert(${E.quot}x${E.quot})${E.lt}/script${E.gt} ${E.amp} Uji`));
    assert.ok(single.content.includes(`${E.lt}img src=x onerror=alert(1)${E.gt}`));
    assert.ok(single.content.includes(`${E.lt}script${E.gt}bad()${E.lt}/script${E.gt}`));
    assert.ok(single.content.includes(`<meta name="description" content="Ringkas ${E.quot}jahat${E.quot} ${E.lt}b${E.gt}">`));
    assert.ok(single.content.includes(`<meta name="keywords" content="kata ${E.quot}kunci${E.quot} ${E.lt}x${E.gt}">`));

    const singleJson = lib.exporter.exportArticle({
      title: maliciousTitle, markdown: maliciousMarkdown, focusKeyword: 'kw',
    }, 'json');
    const parsed = JSON.parse(singleJson.content).articles[0];
    assert.equal(parsed.title, maliciousTitle);
    assert.equal(parsed.html.includes('<script'), false);
    assert.ok(parsed.html.includes(`${E.lt}script${E.gt}`));

    const articles = [
      { title: 'Satu', markdown: '# Satu\n\nIsi satu.', focusKeyword: 'kw1', slug: 'satu' },
      { title: 'Dua', markdown: '# Dua\n\nIsi dua.\n\nEXCERPT: Ringkas dua', focusKeyword: 'kw2', slug: 'dua' },
    ];
    const batchMd = await apiCall('POST', '/api/export', { format: 'md', articles, filename: 'batch-uji' });
    assert.equal(batchMd.status, 200);
    assert.equal(batchMd.headers['content-disposition'], 'attachment; filename="batch-uji.md"');
    assert.ok(batchMd.text.includes('title: "Satu"'));
    assert.ok(batchMd.text.includes('slug: "satu"'));
    assert.ok(batchMd.text.includes('focusKeyword: "kw1"'));
    assert.ok(batchMd.text.includes('title: "Dua"'));
    assert.ok(batchMd.text.includes('excerpt: "Ringkas dua"'));
    assert.ok(batchMd.text.includes('focusKeyword: "kw2"'));
    assert.ok(batchMd.text.includes('\n\n---\n\n'));
    assert.ok(batchMd.text.includes('# Satu'));
    assert.ok(batchMd.text.includes('# Dua'));

    const batchJson = await apiCall('POST', '/api/export', { format: 'json', articles, filename: 'batch-uji' });
    assert.equal(batchJson.status, 200);
    assert.equal(batchJson.headers['content-disposition'], 'attachment; filename="batch-uji.json"');
    assert.equal(batchJson.data.articles.length, 2);
    assert.equal(batchJson.data.articles[0].slug, 'satu');
    assert.equal(batchJson.data.articles[1].slug, 'dua');
    assert.equal(batchJson.data.articles[0].seo.focusKeyword, 'kw1');
    assert.equal(batchJson.data.articles[1].seo.focusKeyword, 'kw2');
    assert.equal(batchJson.data.articles[1].excerpt, 'Ringkas dua');
    assert.equal(batchJson.data.articles.every((article) => article.wordCount > 0), true);

    const batchHtml = await apiCall('POST', '/api/export', { format: 'html', articles, filename: 'batch-uji' });
    assert.equal(batchHtml.status, 200);
    assert.equal(batchHtml.headers['content-disposition'], 'attachment; filename="batch-uji.html"');
    assert.ok(batchHtml.text.includes('<title>batch-uji</title>'));
    assert.ok(batchHtml.text.includes('<h1>Satu</h1>'));
    assert.ok(batchHtml.text.includes('<h1>Dua</h1>'));
    assert.ok(batchHtml.text.includes('<hr>'));
    assert.ok(batchHtml.text.includes('<p>Isi dua.</p>'));

    assert.equal(lib.exporter.exportBatch([], 'md').status, 400);
    assert.equal(lib.exporter.exportBatch(Array.from({ length: 101 }, (_, i) => ({ markdown: `# A${i}\n\nIsi` })), 'json').status, 400);
  } finally {
    await ctx.cleanup();
  }
});

/* ===================== 7. Automation workflow ===================== */

test('P4 workflow: runs stages in order, stops at awaiting-approval, and records automation usage', async () => {
  const stages = lib.jobs.WORKFLOW_STAGES.map((name) => ({
    name, status: 'pending', startedAt: '', finishedAt: '', error: '', summary: {},
  }));
  const job = {
    id: 'job_flow', batchId: 'batch_flow', type: 'workflow', status: 'running',
    keyword: 'workflow topik', topic: 'workflow topik', focusKeyword: 'workflow topik', siteId: 'site_1',
    brief: {
      model: 'vendor/m', lang: 'id', tone: 'netral', angle: 'praktis', words: 200, days: 14,
      notes: '', brandVoice: '', outline: '', skills: [], articleFormat: 'excerpt', enforce: true, sources: [],
    },
    stages,
    progress: { percent: 0, message: '' },
  };
  let artifactState = {};
  const stageCalls = [];
  const ctx = {
    jobId: job.id,
    signal: undefined,
    artifact: async () => (Object.keys(artifactState).length ? JSON.parse(JSON.stringify(artifactState)) : null),
    saveArtifact: async (data) => { artifactState = { ...artifactState, ...data }; return artifactState; },
    setStage: async (name, patch) => {
      stageCalls.push({ name, status: patch.status });
      const stage = stages.find((item) => item.name === name);
      Object.assign(stage, patch);
      if (patch.summary !== undefined) stage.summary = patch.summary;
      if (patch.status === 'running') job.stage = name;
    },
    progress: async (percent, message) => { job.progress = { percent, message }; },
    update: async (mutator) => mutator(job),
  };
  const usageRecords = [];
  let publishCalled = 0;
  const deps = {
    searchNews: async (query, lang, days) => {
      assert.equal(query, 'workflow topik');
      assert.equal(lang, 'id');
      assert.equal(days, 14);
      return {
        provider: 'mock',
        results: [{
          title: 'Sumber A', url: 'https://contoh.id/a', source: 'Contoh',
          date: '2026-12-18T00:00:00.000Z', snippet: 'ringkasan sumber',
        }],
      };
    },
    extractOne: async (url) => ({ url, text: 'Isi sumber yang membahas workflow.' }),
    manageSources: async (input) => ({ count: 1, limit: 8, sources: input.sources || [] }),
    analyzeSerpData: () => ({ count: 1, domains: [{ host: 'contoh.id', count: 1 }], queryCoverage: [{ term: 'workflow', matches: 1 }] }),
    requestEditorialCore: async (body) => {
      assert.equal(body.action, 'outline');
      assert.equal(body.topic, 'workflow topik');
      return { text: '## Bagian Satu\n\n## Bagian Dua' };
    },
    generateArticleCore: async (input) => {
      assert.match(input.outline, /Bagian Satu/);
      assert.equal(input.topic, 'workflow topik');
      return {
        article: '# Judul Workflow\n\nIsi artikel workflow.\n\nEXCERPT: Ringkasan workflow.',
        warning: '', violations: [],
        usage: { inputTokens: 5, outputTokens: 10, totalTokens: 15, usageAvailable: true },
      };
    },
    analyzeSeo: () => ({ summary: { score: 80 } }),
    analyzeKeywords: () => ({ gaps: [{ term: 'workflow' }], terms: [] }),
    analyzeFacts: async () => ({ summary: { total: 0, unsupported: 0 } }),
    analyzeLinks: () => ({ suggestions: [] }),
    tokens: { recordUsage: async (entry) => { usageRecords.push(entry); return { id: 'use_flow_1' }; } },
    publishArticle: async () => { publishCalled++; throw new Error('publish tidak boleh dipanggil otomatis'); },
  };

  const result = await lib.automation.runWorkflow(job, ctx, deps);
  assert.deepEqual(stageCalls.filter((call) => call.status === 'running').map((call) => call.name),
    ['research', 'outline', 'generate', 'seo']);
  assert.equal(stageCalls.filter((call) => call.name === 'review' && call.status === 'completed').length, 1);
  for (const name of ['research', 'outline', 'generate', 'seo', 'review']) {
    assert.equal(stages.find((stage) => stage.name === name).status, 'completed', `${name} should complete`);
  }
  assert.equal(stages.find((stage) => stage.name === 'publish').status, 'pending');
  assert.equal(stageCalls.some((call) => call.name === 'publish'), false);
  assert.equal(publishCalled, 0);

  assert.equal(result.awaitingApproval, true);
  assert.equal(result.percent, 90);
  assert.match(result.message, /persetujuan/);
  assert.equal(result.article.id, 'job_flow');
  assert.equal(result.article.title, 'Judul Workflow');
  assert.equal(result.article.excerpt, 'Ringkasan workflow.');
  assert.equal(result.article.slug, 'workflow-topik');
  assert.equal(result.article.siteId, 'site_1');
  assert.equal(result.article.lang, 'id');
  assert.equal(job.progress.percent, 90);
  assert.match(job.progress.message, /persetujuan/);

  assert.ok(artifactState.sources[0].text.includes('Isi sumber'));
  assert.match(artifactState.outline, /Bagian Satu/);
  assert.match(artifactState.article, /Judul Workflow/);
  assert.equal(artifactState.seo.summary.score, 80);
  assert.equal(artifactState.facts.summary.total, 0);

  assert.equal(usageRecords.length, 1);
  const record = usageRecords[0];
  assert.equal(record.model, 'vendor/m');
  assert.equal(record.provider, 'vendor');
  assert.equal(record.action, 'automation');
  assert.equal(record.jobId, 'job_flow');
  assert.equal(record.batchId, 'batch_flow');
  assert.equal(record.siteId, 'site_1');
  assert.equal(record.usage.usageAvailable, true);
  assert.equal(record.usage.inputTokens, 5);
  assert.equal(record.usage.outputTokens, 10);
  assert.equal(record.usage.totalTokens, 15);
});

test('P4 workflow: stage failure is sanitized, retry resumes, and approval publishes to mock WordPress', async () => {
  const marker = 'P4_WORKFLOW_SECRET_MARKER';
  const wpSecret = 'wp-secret-flow';
  const dir = await makeTempDir();
  const restore = applyEnv({ SITE_SECRET_KEY: marker, AUTO_PUBLISH_ENABLED: undefined, WORKFLOW_AUTO_APPROVE: undefined });
  let postCounter = 600;
  const wpMock = createWpFetch((record) => {
    const body = JSON.parse(record.bodyText);
    postCounter++;
    return { id: postCounter, link: `https://contoh.id/${body.slug}/`, status: body.status, slug: body.slug };
  });
  let searchCalls = 0;
  let outlineCalls = 0;
  let generateCalls = 0;
  let failOutline = true;
  const deps = {
    runWorkflow: lib.automation.runWorkflow,
    searchNews: async () => {
      searchCalls++;
      return {
        provider: 'mock',
        results: [{
          title: 'Sumber Workflow', url: 'https://contoh.id/sumber',
          date: new Date().toISOString(), snippet: 'ringkasan',
        }],
      };
    },
    extractOne: async (url) => ({ url, text: 'Isi sumber workflow yang cukup.' }),
    manageSources: async (input) => ({ count: 1, limit: 8, sources: input.sources || [] }),
    analyzeSerpData: () => ({ count: 1, domains: [{ host: 'contoh.id', count: 1 }], queryCoverage: [] }),
    requestEditorialCore: async () => {
      outlineCalls++;
      if (failOutline) throw new Error('gagal outline ' + marker);
      return { text: '## Bagian Satu\n\n## Bagian Dua' };
    },
    generateArticleCore: async () => {
      generateCalls++;
      return {
        article: '# Judul Workflow\n\nIsi artikel workflow.\n\nEXCERPT: Ringkasan workflow.',
        warning: '', violations: [],
        usage: { inputTokens: 5, outputTokens: 10, totalTokens: 15, usageAvailable: true },
      };
    },
    analyzeSeo: () => ({ summary: { score: 90 } }),
    analyzeKeywords: () => ({ gaps: [], terms: [] }),
    analyzeFacts: async () => ({ summary: { total: 0 } }),
    analyzeLinks: () => null,
    tokens: { recordUsage: async () => ({ id: 'use_flow' }) },
    sites: {
      getWithPassword: async (id) => ({ id, url: 'https://contoh.id', username: 'editor', appPasswordPlain: wpSecret }),
    },
    publishArticle: lib.wordpress.publishArticle,
    fetch: wpMock,
  };
  const { queue } = await makeQueue(dir, deps);
  try {
    const created = await queue.createJob({
      keyword: 'workflow topik', type: 'workflow', siteId: 'site_wf', focusKeyword: 'workflow topik',
      brief: { model: 'vendor/m', lang: 'id', words: 200 },
    });
    const jobId = created.job.id;
    await waitFor(async () => (await queue.get(jobId)).status === 'failed', 'workflow failed');
    const failed = await queue.get(jobId);
    assert.equal(failed.attempts, 1);
    assert.match(failed.error, /gagal outline/);
    assert.equal(failed.error.includes(marker), false);
    assert.ok(failed.error.includes('[REDACTED]'));
    const researchStage = failed.stages.find((stage) => stage.name === 'research');
    const outlineStage = failed.stages.find((stage) => stage.name === 'outline');
    assert.equal(researchStage.status, 'completed');
    assert.equal(outlineStage.status, 'failed');
    assert.match(outlineStage.error, /gagal outline/);
    assert.equal(outlineStage.error.includes(marker), false);
    for (const name of ['generate', 'seo', 'review', 'publish']) {
      assert.equal(failed.stages.find((stage) => stage.name === name).status, 'pending', `${name} pending`);
    }
    assert.equal(searchCalls, 1);
    assert.equal(outlineCalls, 1);
    assert.equal(generateCalls, 0);
    assert.equal(wpMock.calls.length, 0);
    const partialArtifact = await queue.artifact(jobId);
    assert.ok(partialArtifact);
    assert.equal(partialArtifact.article, undefined);

    failOutline = false;
    const retried = await queue.retry(jobId);
    assert.equal(retried.status, 202);
    await waitFor(async () => (await queue.get(jobId)).status === 'awaiting-approval', 'workflow awaiting approval');
    const awaiting = await queue.get(jobId);
    assert.equal(awaiting.attempts, 2);
    assert.equal(searchCalls, 1);
    assert.equal(outlineCalls, 2);
    assert.equal(generateCalls, 1);
    assert.equal(wpMock.calls.length, 0);
    for (const name of ['research', 'outline', 'generate', 'seo', 'review']) {
      assert.equal(awaiting.stages.find((stage) => stage.name === name).status, 'completed', `${name} completed`);
    }
    assert.equal(awaiting.stages.find((stage) => stage.name === 'publish').status, 'pending');
    assert.equal(awaiting.progress.percent, 90);
    assert.match(awaiting.progress.message, /persetujuan/);
    const fullArtifact = await queue.artifact(jobId);
    assert.ok(fullArtifact.article.includes('Judul Workflow'));

    const published = await queue.publishJob(jobId, { siteId: 'site_wf', mode: 'publish', approved: true });
    assert.equal(published.status, 200);
    assert.ok(published.wordpress);
    assert.equal(published.wordpress.postId, 601);
    assert.equal(published.wordpress.url, 'https://contoh.id/workflow-topik/');
    assert.equal(published.wordpress.status, 'publish');
    assert.equal(wpMock.calls.length, 1);
    const call = wpMock.calls[0];
    assert.equal(call.method, 'POST');
    assert.equal(call.url, 'https://contoh.id/wp-json/wp/v2/posts');
    assert.equal(call.headers.Authorization, 'Basic ' + Buffer.from(`editor:${wpSecret}`).toString('base64'));
    const sent = JSON.parse(call.bodyText);
    assert.equal(sent.title, 'Judul Workflow');
    assert.equal(sent.status, 'publish');
    assert.equal(sent.slug, 'workflow-topik');
    assert.match(sent.content, /<p>Isi artikel workflow\.<\/p>/);
    const done = await queue.get(jobId);
    assert.equal(done.status, 'completed');
    assert.equal(done.wordpress.postId, 601);
    assert.equal(done.stages.find((stage) => stage.name === 'publish').status, 'completed');
    assert.equal(done.stages.find((stage) => stage.name === 'publish').summary.postId, 601);
    assert.equal(JSON.stringify(done).includes(wpSecret), false);
    assert.equal(JSON.stringify(done).includes(marker), false);
  } finally {
    queue.stop();
    restore();
    await rmDir(dir);
  }
});

test('P4 workflow: awaiting-approval workflow can be cancelled and second cancel is rejected', async () => {
  const dir = await makeTempDir();
  const { queue } = await makeQueue(dir, {
    runWorkflow: async (job, ctx) => {
      await ctx.saveArtifact({ article: '# Workflow Batal\n\nIsi.' });
      return { awaitingApproval: true, article: '', percent: 90, message: 'Menunggu persetujuan.' };
    },
  });
  try {
    const created = await queue.createJob({
      keyword: 'workflow batal', type: 'workflow', brief: { model: 'vendor/m' },
    });
    const id = created.job.id;
    await waitFor(async () => (await queue.get(id)).status === 'awaiting-approval', 'workflow awaiting approval');
    const cancelled = await queue.cancel(id);
    assert.equal(cancelled.status, 202);
    assert.equal(cancelled.job.status, 'cancelled');
    assert.equal((await queue.get(id)).status, 'cancelled');
    const again = await queue.cancel(id);
    assert.equal(again.status, 409);
  } finally {
    queue.stop();
    await rmDir(dir);
  }
});

/* ===================== 8. Auth ===================== */

test('P4 auth: Phase 4 routes reject missing X-App-Password with 401 and accept valid password', async () => {
  const dir = await makeTempDir();
  try {
    const script = `
const assert = require('node:assert/strict');
const { route } = require('./server');
function res() { return { status: 0, headers: {}, setHeader(k, v) { this.headers[String(k).toLowerCase()] = v; }, writeHead(code) { this.status = code; }, end() {} }; }
(async () => {
  const routes = [['GET', '/api/sites'], ['GET', '/api/jobs'], ['GET', '/api/schedules'], ['POST', '/api/export'], ['GET', '/api/usage'], ['GET', '/api/pricing'], ['GET', '/api/workflows']];
  for (const [method, url] of routes) {
    const response = res();
    await route({ url, method, socket: { remoteAddress: '127.0.0.1' }, headers: {} }, response);
    assert.equal(response.status, 401, method + ' ' + url + ' expected 401 got ' + response.status);
  }
  const ok = res();
  await route({ url: '/api/sites', method: 'GET', socket: { remoteAddress: '127.0.0.1' }, headers: { 'x-app-password': 'p4-app-pass' } }, ok);
  assert.equal(ok.status, 200, 'authorized /api/sites got ' + ok.status);
  console.log('auth-ok');
})().catch((error) => { console.error(error); process.exit(1); });
`;
    const output = execFileSync(process.execPath, ['-e', script], {
      cwd: path.join(__dirname, '..'),
      env: { ...process.env, APP_PASSWORD: 'p4-app-pass', DATA_DIR: dir },
      encoding: 'utf8',
      timeout: 20000,
    });
    assert.match(output, /auth-ok/);
  } finally {
    await rmDir(dir);
  }
});

/* ===================== 9. UI static checks ===================== */

test('P4 UI: new sections, nav links, bound ids, handlers exist, and Phase 4 client never stores credentials', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  for (const id of ['automation', 'publishing', 'usage']) {
    assert.ok(html.includes(`<section id="${id}"`), `missing section ${id}`);
  }
  for (const href of ['#automation', '#publishing', '#usage']) {
    const count = (html.match(new RegExp(`href="${href}"`, 'g')) || []).length;
    assert.ok(count >= 2, `expected nav link ${href} in rail and drawer, found ${count}`);
  }

  const markup = html.slice(0, html.indexOf('<script'));
  const markupIds = new Set([...markup.matchAll(/id="([^"]+)"/g)].map((match) => match[1]));
  const p4TextIds = [...html.matchAll(/p4Text\('([^']+)'\)/g)].map((match) => match[1]);
  assert.ok(p4TextIds.length > 10, 'expected p4Text bindings');
  for (const id of new Set(p4TextIds)) {
    assert.ok(markupIds.has(id), `p4Text references missing markup id ${id}`);
  }

  const p4Start = html.indexOf('const p4State');
  const endMarker = 'p4Init();';
  const p4End = html.indexOf(endMarker, p4Start);
  assert.ok(p4Start > 0 && p4End > p4Start, 'could not find Phase 4 script slice');
  const p4Code = html.slice(p4Start, p4End + endMarker.length);

  for (const name of [
    'p4Init', 'p4Api', 'p4Json', 'p4BulkSubmit', 'p4LoadJobs', 'p4LoadWorkflows',
    'p4SiteSave', 'p4SiteTestForm', 'p4ScheduleCreate', 'p4UsageLoad', 'p4PricingSave',
    'p4DownloadExport', 'p4ExportCurrent', 'p4StopPolling', 'p4SyncPolling',
  ]) {
    assert.ok(new RegExp(`function ${name}\\(`).test(p4Code), `missing handler ${name}`);
  }

  assert.equal(/localStorage|sessionStorage/.test(p4Code), false, 'Phase 4 client must not use web storage');
  assert.equal(/innerHTML/.test(p4Code), false, 'Phase 4 client must not use innerHTML');
  assert.ok(p4Code.includes("'X-App-Password'"), 'p4Api must send X-App-Password header');
  assert.ok(html.includes('<input type="password" id="p4SitePassword"'), 'site password field must be type=password');
  assert.ok(p4Code.includes("appPassword: p4Text('p4SitePassword').value"));
  for (const endpoint of ['/api/sites', '/api/jobs', '/api/schedules', '/api/usage', '/api/pricing', '/api/export', '/api/workflows']) {
    assert.ok(p4Code.includes(endpoint), `Phase 4 client missing endpoint ${endpoint}`);
  }
});
