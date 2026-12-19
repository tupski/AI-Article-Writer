'use strict';
// Scheduler durabel untuk publish terjadwal. Waktu lokal + zona disimpan bersama
// scheduledFor UTC. Auto-publish default false dan digerbang env + approval.
const crypto = require('node:crypto');
const { JsonStore } = require('./store');
const { safeError } = require('./redact');
const { normalizeArticle } = require('./export');

const DEFAULT_TIME_ZONE = 'Asia/Jakarta';
const TICK_INTERVAL_MS = 20_000;
const TERMINAL_STATUSES = new Set(['published', 'cancelled', 'needs-reconcile']);
const RESCHEDULABLE = new Set(['scheduled', 'awaiting-approval', 'failed']);
const CANCELLABLE = new Set(['scheduled', 'awaiting-approval', 'failed']);

function autoPublishEnabled() {
  return String(process.env.AUTO_PUBLISH_ENABLED || '').toLowerCase() === 'true';
}

function validateTimeZone(timeZone) {
  if (typeof timeZone !== 'string' || !timeZone.trim()) return { error: 'Zona waktu wajib diisi.' };
  const value = timeZone.trim().slice(0, 64);
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value }).format(new Date());
    return { timeZone: value };
  } catch {
    return { error: `Zona waktu tidak dikenal: ${value}` };
  }
}

function parseLocal(localDateTime) {
  const match = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(String(localDateTime || '').trim());
  if (!match) return null;
  const [, y, mo, d, h, mi, s] = match;
  const parts = { year: +y, month: +mo, day: +d, hour: +h, minute: +mi, second: +(s || 0) };
  const check = new Date(Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second));
  if (check.getUTCFullYear() !== parts.year || check.getUTCMonth() !== parts.month - 1 || check.getUTCDate() !== parts.day
    || check.getUTCHours() !== parts.hour || check.getUTCMinutes() !== parts.minute || check.getUTCSeconds() !== parts.second) {
    return null;
  }
  return parts;
}

function timeZoneOffsetMs(utcMs, timeZone) {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  });
  const map = {};
  for (const part of formatter.formatToParts(new Date(utcMs))) {
    if (part.type !== 'literal') map[part.type] = Number(part.value);
  }
  const asUtc = Date.UTC(map.year, map.month - 1, map.day, map.hour, map.minute, map.second);
  return asUtc - (Math.floor(utcMs / 1000) * 1000);
}

// Konversi waktu lokal zona -> UTC. Menolak waktu yang tidak ada (DST gap) dan
// menandai waktu ambigu (fall-back) dengan offset lebih awal.
function zonedLocalToUtc(localDateTime, timeZone = DEFAULT_TIME_ZONE) {
  const zone = validateTimeZone(timeZone);
  if (zone.error) return { error: zone.error };
  const parts = parseLocal(localDateTime);
  if (!parts) return { error: 'Format waktu lokal tidak valid (gunakan YYYY-MM-DDTHH:mm).' };
  const naiveUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  const offsets = new Set();
  for (const deltaHours of [-36, -12, 0, 12, 36]) {
    offsets.add(timeZoneOffsetMs(naiveUtc + deltaHours * 3600_000, zone.timeZone));
  }
  const candidates = [...offsets].map((offset) => ({ offset, utcMs: naiveUtc - offset }));
  const valid = candidates.filter(({ offset, utcMs }) => timeZoneOffsetMs(utcMs, zone.timeZone) === offset);
  const matches = valid.filter(({ utcMs }) => {
    const roundTrip = new Date(utcMs).toLocaleString('sv-SE', { timeZone: zone.timeZone, hourCycle: 'h23' })
      .replace(' ', 'T').padStart(16, '0');
    const wanted = `${String(parts.year).padStart(4, '0')}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}T${String(parts.hour).padStart(2, '0')}:${String(parts.minute).padStart(2, '0')}`;
    return roundTrip.slice(0, 16) === wanted;
  });
  if (!matches.length) {
    return { error: 'Waktu lokal tidak ada pada zona ini (transisi DST). Pilih waktu lain.' };
  }
  matches.sort((a, b) => a.utcMs - b.utcMs);
  const chosen = matches[0];
  return {
    scheduledFor: new Date(chosen.utcMs).toISOString(),
    timeZone: zone.timeZone,
    ambiguous: matches.length > 1,
    offsetMinutes: chosen.offset / 60000,
  };
}

function nextDue(schedules, nowMs = Date.now()) {
  let earliest = null;
  for (const schedule of schedules || []) {
    if (schedule.status !== 'scheduled' || !schedule.scheduledFor) continue;
    const time = Date.parse(schedule.scheduledFor);
    if (!Number.isFinite(time) || time > nowMs) continue;
    if (earliest === null || time < earliest) earliest = time;
  }
  return earliest === null ? null : new Date(earliest).toISOString();
}

class Scheduler {
  constructor(options = {}) {
    this.store = options.store || new JsonStore({ dataDir: options.dataDir });
    this.file = options.file || 'schedules.json';
    this.jobs = options.jobs || null;
    this.deps = options.deps || {};
    this.timer = null;
    this.processing = new Set();
    this.ticking = false;
    this.intervalMs = options.intervalMs || TICK_INTERVAL_MS;
  }

  async #loadData() {
    const data = await this.store.load(this.file, { version: 1, updatedAt: '', schedules: [] }, { mode: 0o600 });
    if (!Array.isArray(data.schedules)) data.schedules = [];
    return data;
  }

  async #save(mutator) {
    let result;
    await this.store.update(this.file, (data) => {
      const next = data && typeof data === 'object' ? data : { version: 1, schedules: [] };
      if (!Array.isArray(next.schedules)) next.schedules = [];
      result = mutator(next);
      next.version = 1;
      next.updatedAt = new Date().toISOString();
      return next;
    }, { version: 1, schedules: [] });
    return result;
  }

  async init() {
    const data = await this.#loadData();
    const now = new Date().toISOString();
    let changed = false;
    for (const schedule of data.schedules) {
      if (schedule.status === 'publishing') {
        // Restart di tengah publish: jangan ulang otomatis.
        schedule.status = schedule.wordpressPostId ? 'published' : 'needs-reconcile';
        schedule.error = schedule.wordpressPostId ? '' : 'Proses terhenti saat publish; periksa WordPress sebelum lanjut.';
        schedule.updatedAt = now;
        changed = true;
      }
    }
    if (changed) await this.store.save(this.file, data);
    return this;
  }

  start() {
    if (this.timer) return this;
    this.timer = setInterval(() => { this.tick().catch((error) => console.error('scheduler tick:', safeError(error))); }, this.intervalMs);
    this.timer.unref?.();
    return this;
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async list(options = {}) {
    const data = await this.#loadData();
    let schedules = data.schedules.slice().reverse();
    if (options.status) schedules = schedules.filter((item) => item.status === options.status);
    if (options.siteId) schedules = schedules.filter((item) => item.siteId === options.siteId);
    return { schedules, nextDue: nextDue(data.schedules) };
  }

  async get(id) {
    const data = await this.#loadData();
    return data.schedules.find((item) => item.id === id) || null;
  }

  async hasActiveSchedulesForSite(siteId) {
    const data = await this.#loadData();
    return data.schedules.some((item) => item.siteId === siteId && !['published', 'cancelled'].includes(item.status));
  }

  async create(input = {}) {
    if (!this.jobs) return { error: 'JobQueue tidak tersedia.', status: 500 };
    const jobId = typeof input.jobId === 'string' ? input.jobId.trim() : '';
    if (!jobId) return { error: 'jobId wajib diisi.', status: 400 };
    const job = await this.jobs.get(jobId);
    if (!job) return { error: 'Job tidak ditemukan.', status: 404 };
    if (job.wordpress?.postId) return { error: 'Job sudah dipublikasikan; jadwal baru ditolak.', status: 409 };
    const siteId = typeof input.siteId === 'string' && input.siteId.trim() ? input.siteId.trim() : job.siteId;
    if (!siteId) return { error: 'siteId wajib diisi.', status: 400 };
    const converted = zonedLocalToUtc(input.localDateTime, input.timeZone || DEFAULT_TIME_ZONE);
    if (converted.error) return { error: converted.error, status: 400 };
    const now = new Date().toISOString();
    const schedule = {
      id: `sch_${crypto.randomBytes(6).toString('hex')}`,
      jobId,
      siteId,
      localDateTime: String(input.localDateTime),
      timeZone: converted.timeZone,
      scheduledFor: converted.scheduledFor,
      status: 'scheduled',
      autoPublish: input.autoPublish === true,
      wordpressPostId: null,
      wordpressUrl: '',
      createdAt: now,
      updatedAt: now,
      lastRunAt: '',
      attempts: 0,
      error: '',
      ambiguous: converted.ambiguous === true,
    };
    await this.#save((data) => { data.schedules.push(schedule); });
    // Tick segera untuk jadwal yang sudah due; di-await agar tidak balapan dengan
    // tick berikutnya (guard `ticking` akan menolak tick bersamaan).
    await this.tick();
    return { schedule, ambiguous: converted.ambiguous === true, status: 201 };
  }

  async reschedule(id, input = {}) {
    const existing = await this.get(id);
    if (!existing) return { error: 'Jadwal tidak ditemukan.', status: 404 };
    if (!RESCHEDULABLE.has(existing.status)) {
      return { error: 'Jadwal pada status ini tidak dapat dijadwalkan ulang.', status: 409 };
    }
    const localDateTime = input.localDateTime ?? existing.localDateTime;
    const timeZone = input.timeZone ?? existing.timeZone;
    const converted = zonedLocalToUtc(localDateTime, timeZone);
    if (converted.error) return { error: converted.error, status: 400 };
    const updated = await this.#save((data) => {
      const schedule = data.schedules.find((item) => item.id === id);
      if (!schedule) return null;
      schedule.localDateTime = String(localDateTime);
      schedule.timeZone = converted.timeZone;
      schedule.scheduledFor = converted.scheduledFor;
      schedule.status = 'scheduled';
      schedule.error = '';
      schedule.updatedAt = new Date().toISOString();
      schedule.ambiguous = converted.ambiguous === true;
      return { ...schedule };
    });
    if (!updated) return { error: 'Jadwal tidak ditemukan.', status: 404 };
    await this.tick();
    return { schedule: updated, ambiguous: converted.ambiguous === true, status: 200 };
  }

  async cancel(id) {
    const existing = await this.get(id);
    if (!existing) return { error: 'Jadwal tidak ditemukan.', status: 404 };
    if (!CANCELLABLE.has(existing.status)) return { error: 'Jadwal sudah mulai atau selesai dipublikasikan.', status: 409 };
    const updated = await this.#save((data) => {
      const schedule = data.schedules.find((item) => item.id === id);
      if (!schedule) return null;
      schedule.status = 'cancelled';
      schedule.updatedAt = new Date().toISOString();
      return { ...schedule };
    });
    return { schedule: updated, status: 200 };
  }

  async approve(id, options = {}) {
    const existing = await this.get(id);
    if (!existing) return { error: 'Jadwal tidak ditemukan.', status: 404 };
    if (existing.status === 'published') return { error: 'Jadwal sudah dipublikasikan.', status: 409 };
    if (!['awaiting-approval', 'scheduled', 'failed'].includes(existing.status)) {
      return { error: 'Jadwal tidak dapat diproses pada status ini.', status: 409 };
    }
    return this.#publish(id, { ...options, manual: true, approved: options.approved !== false });
  }

  // tick: hanya entry scheduled yang due. In-memory Set mencegah dua tick memproses entry sama.
  async tick(nowMs = Date.now()) {
    if (this.ticking) return;
    this.ticking = true;
    try {
      const data = await this.#loadData();
      const due = data.schedules.filter((schedule) =>
        schedule.status === 'scheduled'
        && !this.processing.has(schedule.id)
        && Number.isFinite(Date.parse(schedule.scheduledFor))
        && Date.parse(schedule.scheduledFor) <= nowMs);
      for (const schedule of due) {
        // #publish memakai set `processing` sebagai lock; tick tidak boleh
        // memegang lock yang sama sebelum memanggilnya. `ticking` sudah
        // menserialkan tick, dan lock mencegah publish ganda.
        const job = this.jobs ? await this.jobs.get(schedule.jobId) : null;
        const approvedForPublish = schedule.autoPublish === true && autoPublishEnabled() && job?.status === 'completed';
        if (approvedForPublish) {
          await this.#publish(schedule.id, { manual: false, approved: true, mode: 'publish' });
        } else {
          await this.#save((json) => {
            const item = json.schedules.find((entry) => entry.id === schedule.id);
            if (!item || item.status !== 'scheduled') return;
            item.status = 'awaiting-approval';
            item.updatedAt = new Date().toISOString();
            item.error = schedule.autoPublish !== true || !autoPublishEnabled()
              ? 'Menunggu persetujuan manual (auto-publish nonaktif).'
              : 'Menunggu job selesai sebelum auto-publish.';
          });
        }
      }
    } finally {
      this.ticking = false;
    }
  }

  async #publish(id, options = {}) {
    if (this.processing.has(id)) return { error: 'Jadwal sedang diproses.', status: 409 };
    this.processing.add(id);
    try {
      const existing = await this.get(id);
      if (!existing) return { error: 'Jadwal tidak ditemukan.', status: 404 };
      if (existing.status === 'published' || existing.wordpressPostId) {
        return { error: 'Jadwal sudah dipublikasikan.', status: 409 };
      }
      if (existing.status === 'publishing') return { error: 'Jadwal sedang diproses.', status: 409 };
      const mode = options.mode === 'publish' ? 'publish' : (existing.autoPublish && autoPublishEnabled() ? 'publish' : 'draft');
      if (mode === 'publish' && options.approved !== true) {
        return { error: 'Publikasi memerlukan persetujuan eksplisit.', status: 403 };
      }
      if (!this.jobs) return { error: 'JobQueue tidak tersedia.', status: 500 };
      const job = await this.jobs.get(existing.jobId);
      if (!job) return { error: 'Job tidak ditemukan.', status: 404 };
      const artifact = await this.jobs.artifact(job.id);
      if (!artifact?.article) return { error: 'Artikel job belum tersedia.', status: 400 };
      const sites = this.deps.sites;
      if (!sites || typeof sites.getWithPassword !== 'function') return { error: 'SiteStore tidak tersedia.', status: 500 };
      const site = await sites.getWithPassword(existing.siteId);
      if (!site) return { error: 'Situs tidak ditemukan.', status: 404 };
      const publishArticle = this.deps.publishArticle;
      if (typeof publishArticle !== 'function') return { error: 'Publisher tidak tersedia.', status: 500 };

      // Status publishing ditulis atomik sebelum panggilan jaringan.
      const locked = await this.#save((data) => {
        const item = data.schedules.find((entry) => entry.id === id);
        if (!item || item.status === 'publishing' || item.status === 'published' || item.wordpressPostId) return null;
        item.status = 'publishing';
        item.attempts = (item.attempts || 0) + 1;
        item.lastRunAt = new Date().toISOString();
        item.updatedAt = new Date().toISOString();
        item.error = '';
        return { ...item };
      });
      if (!locked) return { error: 'Jadwal tidak dapat dikunci untuk publish.', status: 409 };

      const article = normalizeArticle({
        id: job.id,
        markdown: artifact.article,
        focusKeyword: job.focusKeyword,
        slug: artifact.slug || existing.localDateTime?.slice(0, 10) && `${job.focusKeyword || job.keyword}-${existing.id}`,
        siteId: existing.siteId,
        lang: job.brief?.lang,
        wordpress: job.wordpress,
      });
      const slug = artifact.slug || article.slug;
      try {
        let result = null;
        // Cegah publish ganda bila job sudah punya postId.
        if (job.wordpress?.postId && job.wordpress.siteId === existing.siteId) {
          result = { postId: job.wordpress.postId, url: job.wordpress.url || '', status: job.wordpress.status || mode, slug: job.wordpress.slug || slug, mode: 'existing' };
        } else {
          result = await publishArticle(site, {
            markdown: artifact.article,
            title: article.title,
            excerpt: article.excerpt,
            slug,
            status: mode,
            categories: options.categories,
            tags: options.tags,
            featuredMedia: options.featuredMedia,
            author: options.author,
          }, { postId: job.wordpress?.postId }, { ...this.deps, ...(this.deps.wordpress || {}) });
        }
        const wordpress = {
          siteId: existing.siteId,
          postId: result.postId,
          url: result.url || '',
          status: result.status || mode,
          publishedAt: new Date().toISOString(),
          slug: result.slug || slug,
        };
        const updated = await this.#save((data) => {
          const item = data.schedules.find((entry) => entry.id === id);
          if (!item) return null;
          item.status = 'published';
          item.wordpressPostId = wordpress.postId;
          item.wordpressUrl = wordpress.url;
          item.updatedAt = new Date().toISOString();
          item.error = '';
          return { ...item, wordpress };
        });
        await this.jobs.updateJobPublish?.(job.id, wordpress);
        return { schedule: updated, wordpress, status: 200 };
      } catch (error) {
        const message = safeError(error);
        const errorCode = error?.code || 'publish-failed';
        const uncertain = ['network', 'aborted', 'invalid-response', 'http-error'].includes(errorCode) || !error?.status;
        const failed = await this.#save((data) => {
          const item = data.schedules.find((entry) => entry.id === id);
          if (!item) return null;
          item.status = uncertain ? 'needs-reconcile' : 'failed';
          item.error = message;
          item.updatedAt = new Date().toISOString();
          return { ...item };
        });
        return { error: message, schedule: failed, code: uncertain ? 'needs-reconcile' : errorCode, status: 502 };
      }
    } finally {
      this.processing.delete(id);
    }
  }

  async publishNow(id, options = {}) {
    const existing = await this.get(id);
    if (!existing) return { error: 'Jadwal tidak ditemukan.', status: 404 };
    if (existing.status === 'published' || existing.wordpressPostId) {
      return { error: 'Jadwal sudah dipublikasikan.', status: 409 };
    }
    if (existing.status === 'publishing') return { error: 'Jadwal sedang diproses.', status: 409 };
    return this.#publish(id, { ...options, approved: true, manual: true });
  }
}

module.exports = {
  Scheduler,
  zonedLocalToUtc,
  nextDue,
  validateTimeZone,
  autoPublishEnabled,
  DEFAULT_TIME_ZONE,
  TERMINAL_STATUSES,
};
