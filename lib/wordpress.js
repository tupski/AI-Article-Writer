'use strict';
// Klien WordPress REST (wp/v2) tanpa dependensi. Transport diinjeksi lewat deps.fetch.
// Kredensial tidak pernah dilog; error dipetakan ke kode aman.
const { markdownToHtml, slugify } = require('./markdown');
const { safeError } = require('./redact');

const WP_TIMEOUT_MS = 15000;
const WP_MAX_BYTES = 2_000_000;

function webUrl(value) {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url : null;
  } catch {
    return null;
  }
}

function allowInsecureWp() {
  return String(process.env.ALLOW_INSECURE_WP || '').toLowerCase() === 'true';
}

function siteBase(site) {
  const parsed = webUrl(typeof site === 'string' ? site : site?.url);
  if (!parsed) throw Object.assign(new Error('URL situs tidak valid.'), { code: 'invalid-site' });
  if (parsed.protocol === 'http:' && !allowInsecureWp()) {
    throw Object.assign(new Error('URL situs harus HTTPS.'), { code: 'insecure-site' });
  }
  const basePath = parsed.pathname.replace(/\/+$/, '');
  return `${parsed.origin}${basePath}/wp-json/wp/v2`;
}

function basicAuth(username, password) {
  return 'Basic ' + Buffer.from(`${username || ''}:${password || ''}`, 'utf8').toString('base64');
}

function safeWpError(status, code) {
  const map = {
    401: 'auth-failed',
    403: 'auth-failed',
    404: 'not-found',
    409: 'conflict',
    400: 'bad-request',
  };
  return map[status] || code || 'http-error';
}

async function readJsonLimited(response, maxBytes = WP_MAX_BYTES) {
  const contentLength = Number(response.headers?.get?.('content-length') || 0);
  if (contentLength && contentLength > maxBytes) {
    await response.body?.cancel?.().catch(() => {});
    throw Object.assign(new Error('Respons WordPress terlalu besar.'), { code: 'too-large' });
  }
  const text = await response.text();
  if (text.length > maxBytes) throw Object.assign(new Error('Respons WordPress terlalu besar.'), { code: 'too-large' });
  if (!text) return null;
  try { return JSON.parse(text); } catch { throw Object.assign(new Error('Respons WordPress bukan JSON.'), { code: 'invalid-response' }); }
}

async function wordpressRequest(site, pathname, options = {}) {
  const deps = options.deps || {};
  const fetcher = deps.fetch || fetch;
  const method = (options.method || 'GET').toUpperCase();
  const base = siteBase(site);
  let url = new URL(base + pathname);
  const password = typeof site.appPasswordPlain === 'string' ? site.appPasswordPlain : '';
  const headers = {
    Authorization: basicAuth(site.username, password),
    Accept: 'application/json',
    ...(options.headers || {}),
  };
  let body = options.body;
  let redirects = 0;
  const timeoutSignal = AbortSignal.timeout(options.timeoutMs || WP_TIMEOUT_MS);
  let signal = timeoutSignal;
  if (options.signal && typeof AbortSignal.any === 'function') {
    try { signal = AbortSignal.any([options.signal, timeoutSignal]); } catch { signal = timeoutSignal; }
  } else if (options.signal) {
    signal = options.signal;
  }
  while (true) {
    let response;
    try {
      response = await fetcher(url.href, { method, headers, body, signal, redirect: 'manual' });
    } catch (error) {
      if (options.signal?.aborted) throw Object.assign(new Error('Permintaan WordPress dibatalkan.'), { code: 'aborted' });
      throw Object.assign(new Error('Tidak dapat terhubung ke WordPress.'), { code: 'network' });
    }
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers?.get?.('location');
      await response.body?.cancel?.().catch(() => {});
      if (!location || redirects >= 3) throw Object.assign(new Error('Redirect WordPress tidak valid.'), { code: 'invalid-redirect' });
      const next = webUrl(new URL(location, url).href);
      if (!next) throw Object.assign(new Error('Redirect WordPress tidak valid.'), { code: 'invalid-redirect' });
      if (next.protocol === 'http:' && !allowInsecureWp()) {
        throw Object.assign(new Error('Redirect WordPress ke HTTP ditolak.'), { code: 'insecure-redirect' });
      }
      url = next;
      redirects++;
      // 303 selalu GET; 301/302 pada POST diikuti sebagai GET standar fetch.
      if (response.status === 303 || ((response.status === 301 || response.status === 302) && method === 'POST')) {
        options = { ...options, method: 'GET', body: undefined };
        body = undefined;
      }
      continue;
    }
    if (!response.ok) {
      await response.body?.cancel?.().catch(() => {});
      throw Object.assign(new Error(`WordPress HTTP ${response.status}`), {
        code: safeWpError(response.status),
        status: response.status,
      });
    }
    return response;
  }
}

async function requestJson(site, pathname, options = {}) {
  const response = await wordpressRequest(site, pathname, options);
  const data = await readJsonLimited(response, options.maxBytes || WP_MAX_BYTES);
  return { data, response };
}

function siteContext(site, deps = {}) {
  if (!site || typeof site !== 'object') throw Object.assign(new Error('Situs tidak valid.'), { code: 'invalid-site' });
  const plain = typeof deps.appPassword === 'string'
    ? deps.appPassword
    : (typeof site.appPasswordPlain === 'string'
      ? site.appPasswordPlain
      : (deps.decryptPassword ? deps.decryptPassword(site) : ''));
  return { ...site, appPasswordPlain: plain };
}

async function testWordPressConnection(site, deps = {}) {
  try {
    const context = siteContext(site, deps);
    const { data } = await requestJson(context, '/users/me?context=edit', { deps, method: 'GET' });
    const user = data && typeof data === 'object' ? { id: data.id ?? null, name: typeof data.name === 'string' ? data.name : '' } : null;
    if (!user) return { ok: false, code: 'invalid-response' };
    return { ok: true, user };
  } catch (error) {
    const code = error?.code || 'network';
    return { ok: false, code, error: safeError(error) };
  }
}

function normalizeIdList(value) {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.map((item) => Number(item)).filter((item) => Number.isInteger(item) && item > 0))].slice(0, 50);
}

function normalizeTermNames(value) {
  const list = Array.isArray(value) ? value : typeof value === 'string' ? value.split(',') : [];
  return [...new Set(list.map((item) => String(item).trim()).filter((item) => item && item.length <= 60))].slice(0, 20);
}

async function resolveTerms(site, kind, namesOrIds, deps = {}) {
  const taxonomy = kind === 'tags' ? 'tags' : 'categories';
  const context = siteContext(site, deps);
  const numeric = normalizeIdList(namesOrIds);
  const names = normalizeTermNames((Array.isArray(namesOrIds) ? namesOrIds : []).filter((item) => typeof item === 'string'));
  const result = { taxonomy, ids: [...numeric], created: [], missing: [] };
  if (!names.length) return result;
  // Ambil daftar istilah yang ada (pagination sederhana).
  const existing = new Map();
  for (let page = 1; page <= 3; page++) {
    const { data } = await requestJson(context, `/${taxonomy}?per_page=100&page=${page}`, { deps, method: 'GET' });
    if (!Array.isArray(data) || !data.length) break;
    for (const term of data) {
      if (term && typeof term.name === 'string') existing.set(term.name.toLowerCase(), term.id);
    }
    if (data.length < 100) break;
  }
  for (const name of names) {
    const id = existing.get(name.toLowerCase());
    if (id) { result.ids.push(id); continue; }
    if (deps.createMissingTerms !== true) { result.missing.push(name); continue; }
    const { data } = await requestJson(context, `/${taxonomy}`, {
      deps, method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name }),
    });
    if (data && Number.isInteger(Number(data.id))) {
      result.ids.push(Number(data.id));
      result.created.push({ name, id: Number(data.id) });
    } else {
      result.missing.push(name);
    }
  }
  result.ids = [...new Set(result.ids)];
  return result;
}

function multipartBody(fields, file) {
  const boundary = `----ArtikelAI${Date.now().toString(16)}${Math.random().toString(16).slice(2)}`;
  const parts = [];
  for (const [name, value] of Object.entries(fields)) {
    if (value === undefined || value === null) continue;
    parts.push(Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="${String(name).replace(/["\\\r\n]/g, '')}"\r\n\r\n${String(value)}\r\n`,
      'utf8',
    ));
  }
  const safeName = String(file.filename || 'image.png').replace(/["\\\r\n]/g, '_').split(/[\\/]/).pop();
  const contentType = /^image\/(?:png|jpe?g|gif|webp)$/i.test(file.contentType || '') ? file.contentType : 'application/octet-stream';
  parts.push(Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${safeName}"\r\nContent-Type: ${contentType}\r\n\r\n`,
    'utf8',
  ));
  parts.push(Buffer.isBuffer(file.buffer) ? file.buffer : Buffer.from(file.buffer));
  parts.push(Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8'));
  return { body: Buffer.concat(parts), contentType: `multipart/form-data; boundary=${boundary}` };
}

async function uploadFeaturedImage(site, file, deps = {}) {
  const context = siteContext(site, deps);
  const payload = {
    filename: typeof file?.filename === 'string' ? file.filename : 'image.png',
    contentType: typeof file?.contentType === 'string' ? file.contentType : 'image/png',
    buffer: Buffer.isBuffer(file?.buffer) ? file.buffer : Buffer.from(file?.buffer || ''),
  };
  if (!payload.buffer.length) throw Object.assign(new Error('Berkas gambar kosong.'), { code: 'invalid-file' });
  const { body, contentType } = multipartBody({
    alt_text: typeof file?.altText === 'string' ? file.altText.slice(0, 200) : undefined,
  }, payload);
  const { data } = await requestJson(context, '/media', {
    deps, method: 'POST', headers: { 'Content-Type': contentType }, body,
  });
  if (!data || !Number.isInteger(Number(data.id))) throw Object.assign(new Error('Media WordPress tidak mengembalikan ID.'), { code: 'invalid-response' });
  return { id: Number(data.id), url: webUrl(data.source_url)?.href || '' };
}

function buildPostPayload(site, input, deps = {}) {
  const markdown = typeof input?.markdown === 'string' ? input.markdown : (typeof input?.content === 'string' ? input.content : '');
  const title = typeof input?.title === 'string' ? input.title.trim().slice(0, 200) : '';
  const slug = slugify(input?.slug || title || input?.keyword || 'artikel');
  const status = input?.status === 'publish' ? 'publish' : 'draft';
  const excerpt = typeof input?.excerpt === 'string' ? input.excerpt.trim().slice(0, 500) : '';
  const payload = {
    title,
    content: markdownToHtml(markdown),
    status,
    slug,
  };
  if (excerpt) payload.excerpt = excerpt;
  const categories = normalizeIdList(input?.categories);
  const tags = normalizeIdList(input?.tags);
  if (categories.length) payload.categories = categories;
  if (tags.length) payload.tags = tags;
  if (Number.isInteger(Number(input?.featuredMedia)) && Number(input.featuredMedia) > 0) payload.featured_media = Number(input.featuredMedia);
  if (Number.isInteger(Number(input?.author)) && Number(input.author) > 0) payload.author = Number(input.author);
  return payload;
}

function postResult(data) {
  if (!data || !Number.isInteger(Number(data.id))) {
    throw Object.assign(new Error('WordPress tidak mengembalikan ID post.'), { code: 'invalid-response' });
  }
  const link = webUrl(data.link)?.href || '';
  return {
    postId: Number(data.id),
    url: link,
    status: data.status === 'publish' ? 'publish' : 'draft',
    slug: typeof data.slug === 'string' ? data.slug : '',
  };
}

async function createWordPressPost(site, input, deps = {}) {
  const context = siteContext(site, deps);
  const payload = buildPostPayload(context, input, deps);
  const { data } = await requestJson(context, '/posts', {
    deps, method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
  });
  return postResult(data);
}

async function updateWordPressPost(site, postId, input, deps = {}) {
  const id = Number(postId);
  if (!Number.isInteger(id) || id <= 0) throw Object.assign(new Error('ID post WordPress tidak valid.'), { code: 'invalid-post-id' });
  const context = siteContext(site, deps);
  const payload = buildPostPayload(context, input, deps);
  const { data } = await requestJson(context, `/posts/${id}`, {
    deps, method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
  });
  return postResult(data);
}

async function reconcilePostBySlug(site, slug, deps = {}) {
  const context = siteContext(site, deps);
  const target = slugify(slug);
  const { data } = await requestJson(context, `/posts?slug=${encodeURIComponent(target)}&status=any&context=edit`, { deps, method: 'GET' });
  if (!Array.isArray(data) || !data.length) return { found: false };
  const match = data.find((post) => typeof post?.slug === 'string' && post.slug.toLowerCase() === target) || data[0];
  const link = webUrl(match.link)?.href || '';
  return {
    found: true,
    postId: Number(match.id),
    url: link,
    status: match.status === 'publish' ? 'publish' : 'draft',
    slug: typeof match.slug === 'string' ? match.slug : target,
  };
}

// Publish idempoten: update bila postId diketahui, create bila belum.
async function publishArticle(site, article, options = {}, deps = {}) {
  const postId = Number(options.postId || article?.wordpress?.postId || 0);
  const context = siteContext(site, deps);
  if (Number.isInteger(postId) && postId > 0) {
    const updated = await updateWordPressPost(context, postId, article, deps);
    return { ...updated, mode: 'update' };
  }
  const created = await createWordPressPost(context, article, deps);
  return { ...created, mode: 'create' };
}

module.exports = {
  wordpressRequest,
  testWordPressConnection,
  createWordPressPost,
  updateWordPressPost,
  publishArticle,
  resolveTerms,
  uploadFeaturedImage,
  reconcilePostBySlug,
  multipartBody,
  buildPostPayload,
  siteBase,
  basicAuth,
};
