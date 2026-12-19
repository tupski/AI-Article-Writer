'use strict';
// Multi-site management: CRUD situs WordPress, enkripsi appPassword AES-256-GCM
// di penyimpanan, respons selalu teredaksi, default per situs.
const crypto = require('node:crypto');
const { JsonStore } = require('./store');
const { redactSite } = require('./redact');

const KEY_LEN = 32;
const SALT_LEN = 16;
const IV_LEN = 12;
const TAG_LEN = 16;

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

function validateSiteUrl(value) {
  const parsed = webUrl(value);
  if (!parsed) return { error: 'URL situs tidak valid (hanya http/https tanpa kredensial).' };
  if (parsed.protocol === 'http:' && !allowInsecureWp()) {
    return { error: 'URL situs harus HTTPS. Set ALLOW_INSECURE_WP=true untuk WordPress lokal tanpa TLS.' };
  }
  return { url: parsed.origin + parsed.pathname.replace(/\/+$/, '') };
}

function secretKey() {
  return typeof process.env.SITE_SECRET_KEY === 'string' ? process.env.SITE_SECRET_KEY : '';
}

function deriveKey(secret, salt) {
  return crypto.scryptSync(secret, salt, KEY_LEN, { N: 16384, r: 8, p: 1 });
}

function encryptPassword(plain, secret = secretKey()) {
  if (!secret) {
    const error = new Error('SITE_SECRET_KEY belum diatur; kata sandi tidak dapat disimpan.');
    error.status = 400;
    throw error;
  }
  const salt = crypto.randomBytes(SALT_LEN);
  const iv = crypto.randomBytes(IV_LEN);
  const cipher = crypto.createCipheriv('aes-256-gcm', deriveKey(secret, salt), iv);
  const encrypted = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    data: encrypted.toString('base64'),
  };
}

function decryptPassword(payload, secret = secretKey()) {
  if (!payload || typeof payload !== 'object') return '';
  if (!secret) {
    const error = new Error('SITE_SECRET_KEY belum diatur; kata sandi tidak dapat didekripsi.');
    error.status = 400;
    throw error;
  }
  try {
    const salt = Buffer.from(String(payload.salt || ''), 'base64');
    const iv = Buffer.from(String(payload.iv || ''), 'base64');
    const tag = Buffer.from(String(payload.tag || ''), 'base64');
    const data = Buffer.from(String(payload.data || ''), 'base64');
    if (salt.length !== SALT_LEN || iv.length !== IV_LEN || tag.length !== TAG_LEN) throw new Error('format');
    const decipher = crypto.createDecipheriv('aes-256-gcm', deriveKey(secret, salt), iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  } catch {
    const error = new Error('Kata sandi situs tidak dapat didekripsi dengan SITE_SECRET_KEY saat ini.');
    error.status = 400;
    throw error;
  }
}

const DEFAULT_WORDPRESS = Object.freeze({
  defaultStatus: 'draft',
  defaultCategoryIds: [],
  defaultTags: [],
  defaultAuthorId: null,
});

const DEFAULT_SITE_DEFAULTS = Object.freeze({
  model: '',
  lang: 'id',
  tone: 'netral',
  angle: 'praktis',
  words: 1200,
  notes: '',
  brandVoice: '',
  outline: '',
  skills: [],
  articleFormat: 'excerpt',
});

function cleanString(value, max) {
  return typeof value === 'string' ? value.replace(/\r\n?/g, '\n').trim().slice(0, max) : '';
}

function normalizeWordpress(input, base = DEFAULT_WORDPRESS) {
  const source = input && typeof input === 'object' ? input : {};
  const status = source.defaultStatus === 'publish' ? 'publish' : (source.defaultStatus === 'draft' ? 'draft' : base.defaultStatus || 'draft');
  const categoryIds = Array.isArray(source.defaultCategoryIds) ? source.defaultCategoryIds : base.defaultCategoryIds || [];
  const tags = Array.isArray(source.defaultTags) ? source.defaultTags : base.defaultTags || [];
  return {
    defaultStatus: status,
    defaultCategoryIds: [...new Set(categoryIds.map((id) => Number(id)).filter((id) => Number.isInteger(id) && id > 0))].slice(0, 20),
    defaultTags: [...new Set(tags.flatMap((tag) => typeof tag === 'string' ? tag.split(',') : [String(tag || '')]).map((tag) => tag.trim()).filter(Boolean))].slice(0, 20),
    defaultAuthorId: Number.isInteger(Number(source.defaultAuthorId ?? base.defaultAuthorId)) && Number(source.defaultAuthorId ?? base.defaultAuthorId) > 0
      ? Number(source.defaultAuthorId ?? base.defaultAuthorId)
      : null,
  };
}

function normalizeDefaults(input, base = DEFAULT_SITE_DEFAULTS) {
  const source = input && typeof input === 'object' ? input : {};
  const pick = (key, max) => (typeof source[key] === 'string' ? cleanString(source[key], max) : base[key]);
  const words = Number(source.words);
  return {
    model: pick('model', 250),
    lang: source.lang === 'en' ? 'en' : (source.lang === 'id' ? 'id' : base.lang),
    tone: ['netral', 'santai', 'formal', 'opini'].includes(source.tone) ? source.tone : base.tone,
    angle: ['praktis', 'berita'].includes(source.angle) ? source.angle : base.angle,
    words: Number.isFinite(words) && words >= 200 && words <= 5000 ? Math.round(words) : base.words,
    notes: pick('notes', 3000),
    brandVoice: pick('brandVoice', 2000),
    outline: pick('outline', 8000),
    skills: Array.isArray(source.skills) ? [...new Set(source.skills.filter((id) => typeof id === 'string'))].slice(0, 5) : base.skills,
    articleFormat: source.articleFormat === 'meta' ? 'meta' : (source.articleFormat === 'excerpt' ? 'excerpt' : base.articleFormat),
  };
}

class SiteStore {
  constructor(options = {}) {
    this.store = options.store || new JsonStore({ dataDir: options.dataDir });
    this.file = options.file || 'sites.json';
    this.secret = typeof options.secret === 'string' ? options.secret : null;
  }

  #secretValue() {
    return this.secret !== null ? this.secret : secretKey();
  }

  async #loadRaw() {
    const data = await this.store.load(this.file, { version: 1, updatedAt: '', sites: [] }, { mode: 0o600 });
    if (!Array.isArray(data.sites)) data.sites = [];
    return data;
  }

  async list() {
    const data = await this.#loadRaw();
    return data.sites.map(redactSite);
  }

  async getRaw(id) {
    const data = await this.#loadRaw();
    return data.sites.find((site) => site.id === id) || null;
  }

  async get(id, { includeSecret = false } = {}) {
    const site = await this.getRaw(id);
    if (!site) return null;
    return includeSecret ? { ...site } : redactSite(site);
  }

  async getWithPassword(id) {
    const site = await this.getRaw(id);
    if (!site) return null;
    const appPassword = decryptPassword(site.appPassword, this.#secretValue());
    return { ...site, appPasswordPlain: appPassword };
  }

  async create(input) {
    const name = cleanString(input?.name, 120);
    if (!name) return { error: 'Nama situs wajib diisi.', status: 400 };
    const urlCheck = validateSiteUrl(input?.url);
    if (urlCheck.error) return { error: urlCheck.error, status: 400 };
    const username = cleanString(input?.username, 120);
    if (!username) return { error: 'Username WordPress wajib diisi.', status: 400 };
    const plainPassword = typeof input?.appPassword === 'string' ? input.appPassword : '';
    if (!plainPassword) return { error: 'Kata sandi aplikasi WordPress wajib diisi.', status: 400 };
    let encrypted;
    try {
      encrypted = encryptPassword(plainPassword, this.#secretValue());
    } catch (error) {
      return { error: error.message, status: error.status || 400 };
    }
    const now = new Date().toISOString();
    const site = {
      id: `site_${crypto.randomBytes(6).toString('hex')}`,
      name,
      url: urlCheck.url,
      username,
      appPassword: encrypted,
      wordpress: normalizeWordpress(input?.wordpress),
      defaults: normalizeDefaults(input?.defaults),
      createdAt: now,
      updatedAt: now,
    };
    await this.store.update(this.file, (data) => {
      const next = data && typeof data === 'object' ? data : { version: 1, sites: [] };
      if (!Array.isArray(next.sites)) next.sites = [];
      next.version = 1;
      next.updatedAt = now;
      next.sites.push(site);
      return next;
    }, { version: 1, sites: [] });
    return { site: redactSite(site), status: 201 };
  }

  async update(id, input) {
    const existing = await this.getRaw(id);
    if (!existing) return { error: 'Situs tidak ditemukan.', status: 404 };
    if (input?.name !== undefined) {
      const name = cleanString(input.name, 120);
      if (!name) return { error: 'Nama situs wajib diisi.', status: 400 };
    }
    if (input?.url !== undefined) {
      const urlCheck = validateSiteUrl(input.url);
      if (urlCheck.error) return { error: urlCheck.error, status: 400 };
    }
    let encrypted = existing.appPassword;
    if (input?.appPassword === null) {
      encrypted = null;
    } else if (typeof input?.appPassword === 'string') {
      if (input.appPassword === '') {
        // Kosong = pertahankan.
      } else {
        try {
          encrypted = encryptPassword(input.appPassword, this.#secretValue());
        } catch (error) {
          return { error: error.message, status: error.status || 400 };
        }
      }
    }
    const now = new Date().toISOString();
    let updated = null;
    await this.store.update(this.file, (data) => {
      const next = data && typeof data === 'object' ? data : { version: 1, sites: [] };
      if (!Array.isArray(next.sites)) next.sites = [];
      const index = next.sites.findIndex((site) => site.id === id);
      if (index === -1) return undefined;
      const current = next.sites[index];
      const merged = {
        ...current,
        name: input?.name !== undefined ? cleanString(input.name, 120) : current.name,
        url: input?.url !== undefined ? validateSiteUrl(input.url).url : current.url,
        username: input?.username !== undefined ? cleanString(input.username, 120) : current.username,
        appPassword: encrypted,
        wordpress: input?.wordpress !== undefined ? normalizeWordpress(input.wordpress, current.wordpress) : current.wordpress,
        defaults: input?.defaults !== undefined ? normalizeDefaults(input.defaults, current.defaults) : current.defaults,
        updatedAt: now,
      };
      next.version = 1;
      next.updatedAt = now;
      next.sites[index] = merged;
      updated = merged;
      return next;
    }, { version: 1, sites: [] });
    if (!updated) return { error: 'Situs tidak ditemukan.', status: 404 };
    return { site: redactSite(updated), status: 200 };
  }

  async remove(id, options = {}) {
    const existing = await this.getRaw(id);
    if (!existing) return { error: 'Situs tidak ditemukan.', status: 404 };
    if (typeof options.hasActiveJobs === 'function' && await options.hasActiveJobs(id)) {
      return { error: 'Situs masih dipakai job aktif atau jadwal aktif.', status: 409 };
    }
    const now = new Date().toISOString();
    await this.store.update(this.file, (data) => {
      const next = data && typeof data === 'object' ? data : { version: 1, sites: [] };
      if (!Array.isArray(next.sites)) next.sites = [];
      next.sites = next.sites.filter((site) => site.id !== id);
      next.version = 1;
      next.updatedAt = now;
      return next;
    }, { version: 1, sites: [] });
    return { ok: true, id, status: 200 };
  }

  async testConnection(id, deps = {}) {
    const site = await this.getWithPassword(id);
    if (!site) return { error: 'Situs tidak ditemukan.', status: 404 };
    const { testWordPressConnection } = require('./wordpress');
    const result = await testWordPressConnection(site, deps);
    return { result, status: 200 };
  }
}

module.exports = {
  SiteStore,
  encryptPassword,
  decryptPassword,
  validateSiteUrl,
  normalizeDefaults,
  normalizeWordpress,
  allowInsecureWp,
  webUrl,
  DEFAULT_SITE_DEFAULTS,
  DEFAULT_WORDPRESS,
};
