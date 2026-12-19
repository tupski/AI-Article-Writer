'use strict';
// Job queue durable: status pending/running/completed/failed/cancelled (plus
// awaiting-approval/publishing/needs-reconcile untuk alur workflow/publish),
// retry, cancel via AbortController, concurrency semaphore, pemulihan restart.
const crypto = require('node:crypto');
const { JsonStore } = require('./store');
const { safeError } = require('./redact');
const { normalizeArticle } = require('./export');

const JOB_STATUSES = ['pending', 'running', 'completed', 'failed', 'cancelled', 'awaiting-approval', 'publishing', 'needs-reconcile'];
const ACTIVE_STATUSES = new Set(['pending', 'running', 'publishing']);
const WORKFLOW_STAGES = ['research', 'outline', 'generate', 'seo', 'review', 'publish'];

function clampInt(value, min, max, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, Math.round(number)));
}

function envConcurrency() {
  return clampInt(process.env.JOB_CONCURRENCY, 1, 5, 2);
}

function envMaxBatch() {
  return clampInt(process.env.MAX_BATCH_ITEMS, 1, 100, 50);
}

function nowIso() {
  return new Date().toISOString();
}

function newId(prefix) {
  return `${prefix}_${crypto.randomBytes(6).toString('hex')}`;
}

function cleanString(value, max) {
  return typeof value === 'string' ? value.replace(/\r\n?/g, '\n').trim().slice(0, max) : '';
}

function normalizeBrief(input = {}, overrides = {}) {
  const source = { ...(input && typeof input === 'object' ? input : {}), ...(overrides && typeof overrides === 'object' ? overrides : {}) };
  const words = Number(source.words);
  return {
    model: cleanString(source.model, 250),
    lang: source.lang === 'en' ? 'en' : 'id',
    tone: ['netral', 'santai', 'formal', 'opini'].includes(source.tone) ? source.tone : 'netral',
    angle: ['praktis', 'berita'].includes(source.angle) ? source.angle : 'praktis',
    words: Number.isFinite(words) && words >= 200 && words <= 5000 ? Math.round(words) : 1200,
    days: Number.isFinite(Number(source.days)) ? clampInt(source.days, 1, 60, 14) : 14,
    notes: cleanString(source.notes, 3000),
    brandVoice: cleanString(source.brandVoice, 2000),
    outline: cleanString(source.outline, 8000),
    skills: Array.isArray(source.skills) ? [...new Set(source.skills.filter((id) => typeof id === 'string'))].slice(0, 5) : [],
    articleFormat: source.articleFormat === 'meta' ? 'meta' : 'excerpt',
    enforce: source.enforce !== false,
    sources: Array.isArray(source.sources) ? source.sources.slice(0, 8) : [],
    linkCandidates: source.linkCandidates ?? '',
    site: cleanString(source.site, 253),
    seoDomain: cleanString(source.seoDomain, 253),
  };
}

class JobQueue {
  constructor(options = {}) {
    this.store = options.store || new JsonStore({ dataDir: options.dataDir });
    this.file = options.file || 'jobs.json';
    this.concurrency = options.concurrency ?? envConcurrency();
    this.maxBatchItems = options.maxBatchItems ?? envMaxBatch();
    this.deps = options.deps || {};
    this.controllers = new Map();
    this.running = new Set();
    this.queued = false;
    this.stopped = false;
  }

  async #loadData() {
    const data = await this.store.load(this.file, { version: 1, updatedAt: '', jobs: [] }, { mode: 0o600 });
    if (!Array.isArray(data.jobs)) data.jobs = [];
    return data;
  }

  async init() {
    const data = await this.#loadData();
    let changed = false;
    const now = nowIso();
    for (const job of data.jobs) {
      if (job.status === 'running') {
        // Job berjalan yang yatim setelah restart.
        if (job.publishAttempt && !job.wordpress) {
          job.status = 'needs-reconcile';
          job.error = 'Proses terhenti saat publish; rekonsiliasi manual diperlukan sebelum publish ulang.';
        } else if ((job.attempts || 0) < (job.maxAttempts || 3)) {
          job.status = 'pending';
          job.stage = job.stage || (job.type === 'workflow' ? 'research' : 'generate');
        } else {
          job.status = 'failed';
          job.error = 'Job terhenti karena restart server dan batas percobaan tercapai.';
        }
        job.cancelRequested = false;
        job.updatedAt = now;
        changed = true;
      } else if (job.status === 'publishing') {
        job.status = 'needs-reconcile';
        job.error = 'Proses terhenti saat publish; periksa WordPress sebelum mencoba lagi.';
        job.updatedAt = now;
        changed = true;
      }
    }
    if (changed) await this.#saveData(data);
    return this;
  }

  async #saveData(data) {
    data.version = 1;
    data.updatedAt = nowIso();
    await this.store.save(this.file, data);
  }

  async #updateJob(id, mutator) {
    let result = null;
    await this.store.update(this.file, (data) => {
      const next = data && typeof data === 'object' ? data : { version: 1, jobs: [] };
      if (!Array.isArray(next.jobs)) next.jobs = [];
      const job = next.jobs.find((item) => item.id === id);
      if (!job) return undefined;
      const output = mutator ? mutator(job, next) : undefined;
      job.updatedAt = nowIso();
      if (output !== undefined) result = output;
      next.version = 1;
      next.updatedAt = nowIso();
      return next;
    }, { version: 1, jobs: [] });
    return result;
  }

  async artifact(jobId) {
    const data = await this.store.load(`articles/${jobId}.json`, null, { mode: 0o600 });
    return data && typeof data === 'object' ? data : null;
  }

  async saveArtifact(jobId, artifact) {
    const payload = { version: 1, updatedAt: nowIso(), jobId, ...(artifact && typeof artifact === 'object' ? artifact : {}) };
    await this.store.save(`articles/${jobId}.json`, payload);
    return payload;
  }

  async createJob(input = {}) {
    const keyword = cleanString(input.keyword ?? input.topic, 500);
    if (!keyword) return { error: 'Kata kunci/job wajib diisi.', status: 400 };
    const keywordWords = keyword.split(/\s+/).length;
    if (keywordWords > 60) return { error: 'Kata kunci terlalu panjang.', status: 400 };
    const type = input.type === 'workflow' ? 'workflow' : 'generate';
    const brief = normalizeBrief(input.brief, input.overrides);
    if (!input.topic && input.overrides?.topic) brief.topic = cleanString(input.overrides.topic, 500);
    if (!input.topic && input.brief?.topic) brief.topic = cleanString(input.brief.topic, 500);
    const topic = cleanString(brief.topic || keyword, 500);
    const focusKeyword = cleanString(input.focusKeyword ?? brief.focusKeyword ?? keyword, 120);
    const now = nowIso();
    const job = {
      id: newId('job'),
      batchId: input.batchId || newId('batch'),
      type,
      status: 'pending',
      keyword,
      topic,
      focusKeyword,
      siteId: cleanString(input.siteId, 80) || '',
      brief,
      stage: type === 'workflow' ? 'research' : 'generate',
      stages: (type === 'workflow' ? WORKFLOW_STAGES : ['generate']).map((name) => ({
        name, status: 'pending', startedAt: '', finishedAt: '', error: '', summary: {},
      })),
      progress: { percent: 0, message: 'Menunggu antrean.' },
      attempts: 0,
      maxAttempts: clampInt(input.maxAttempts, 1, 5, 3),
      cancelRequested: false,
      error: '',
      usageId: '',
      exportId: '',
      wordpress: null,
      createdAt: now,
      updatedAt: now,
      startedAt: '',
      finishedAt: '',
    };
    job.exportId = job.id;
    await this.store.update(this.file, (data) => {
      const next = data && typeof data === 'object' ? data : { version: 1, jobs: [] };
      if (!Array.isArray(next.jobs)) next.jobs = [];
      next.jobs.push(job);
      next.version = 1;
      next.updatedAt = now;
      return next;
    }, { version: 1, jobs: [] });
    this.kick();
    return { job, status: 201 };
  }

  async createBatch(input = {}) {
    const rawItems = Array.isArray(input.items) ? input.items : (input.keyword || input.topic ? [input.keyword || input.topic] : []);
    if (!rawItems.length) return { error: 'Minimal satu item diperlukan.', status: 400 };
    if (rawItems.length > this.maxBatchItems) return { error: `Maksimum ${this.maxBatchItems} item per batch.`, status: 400 };
    const briefInput = input.brief && typeof input.brief === 'object' ? input.brief : {};
    const type = input.type === 'workflow' ? 'workflow' : 'generate';
    const batchId = newId('batch');
    const jobs = [];
    const skipped = [];
    for (const rawItem of rawItems) {
      const item = typeof rawItem === 'string' ? { keyword: rawItem } : (rawItem && typeof rawItem === 'object' ? rawItem : {});
      const keyword = cleanString(item.keyword ?? item.topic, 500);
      if (!keyword) { skipped.push({ reason: 'kosong' }); continue; }
      const overrides = item.overrides && typeof item.overrides === 'object' ? item.overrides : {};
      if (item.topic !== undefined) overrides.topic = item.topic;
      if (item.notes !== undefined) overrides.notes = item.notes;
      if (item.focusKeyword !== undefined) overrides.focusKeyword = item.focusKeyword;
      const result = await this.createJob({
        keyword,
        brief: briefInput,
        overrides,
        focusKeyword: item.focusKeyword,
        siteId: input.siteId ?? item.siteId,
        type: item.type === 'workflow' ? 'workflow' : type,
        batchId,
        maxAttempts: input.maxAttempts,
      });
      if (result.job) jobs.push(result.job);
    }
    if (!jobs.length) return { error: 'Tidak ada item valid dalam batch.', status: 400 };
    this.kick();
    return { batchId, jobs: jobs.map(summarizeJob), skipped, status: 201 };
  }

  async list(options = {}) {
    const data = await this.#loadData();
    let jobs = data.jobs;
    if (options.status) jobs = jobs.filter((job) => job.status === options.status);
    if (options.batchId) jobs = jobs.filter((job) => job.batchId === options.batchId);
    if (options.siteId) jobs = jobs.filter((job) => job.siteId === options.siteId);
    const limit = clampInt(options.limit, 1, 100, 100);
    const offset = clampInt(options.offset, 0, 1_000_000, 0);
    const total = jobs.length;
    return {
      jobs: jobs.slice().reverse().slice(offset, offset + limit).map(summarizeJob),
      total,
      limit,
      offset,
    };
  }

  async get(id) {
    const data = await this.#loadData();
    return data.jobs.find((job) => job.id === id) || null;
  }

  // Update publik untuk approval/metadata; mutator menerima job dan mengubahnya.
  async update(id, mutator) {
    return this.#updateJob(id, (job) => mutator(job));
  }

  async updateJobPublish(id, wordpress) {
    if (!wordpress || !Number.isInteger(Number(wordpress.postId))) return null;
    return this.#updateJob(id, (job) => {
      job.wordpress = {
        siteId: wordpress.siteId,
        postId: Number(wordpress.postId),
        url: wordpress.url || '',
        status: wordpress.status || 'draft',
        publishedAt: wordpress.publishedAt || nowIso(),
        slug: wordpress.slug || '',
      };
      job.status = 'completed';
      job.finishedAt = job.finishedAt || nowIso();
      return job.wordpress;
    });
  }

  async hasActiveJobsForSite(siteId) {
    if (!siteId) return false;
    const data = await this.#loadData();
    return data.jobs.some((job) => job.siteId === siteId && ACTIVE_STATUSES.has(job.status));
  }

  async cancel(id) {
    const existing = await this.get(id);
    if (!existing) return { error: 'Job tidak ditemukan.', status: 404 };
    if (['completed', 'cancelled', 'publishing', 'needs-reconcile'].includes(existing.status) || existing.wordpress) {
      return { error: 'Job tidak dapat dibatalkan pada status ini.', status: 409 };
    }
    await this.#updateJob(id, (job) => {
      job.cancelRequested = true;
      if (job.status === 'pending' || job.status === 'awaiting-approval') {
        job.status = 'cancelled';
        job.finishedAt = nowIso();
        job.progress = { percent: job.progress?.percent || 0, message: 'Dibatalkan.' };
      } else if (job.status === 'running') {
        job.progress = { percent: job.progress?.percent || 0, message: 'Membatalkan...' };
      }
    });
    const controller = this.controllers.get(id);
    if (controller) controller.abort();
    const updated = await this.get(id);
    return { job: updated, status: 202 };
  }

  async cancelBatch(batchId) {
    const data = await this.#loadData();
    const targets = data.jobs.filter((job) => job.batchId === batchId && !['completed', 'cancelled'].includes(job.status));
    if (!targets.length) return { error: 'Tidak ada job aktif dalam batch.', status: 404 };
    const results = [];
    for (const job of targets) {
      const result = await this.cancel(job.id);
      results.push({ id: job.id, status: result.status || 409, error: result.error || '' });
    }
    return { batchId, cancelled: results.filter((item) => item.status === 202), status: 202 };
  }

  async retry(id) {
    const existing = await this.get(id);
    if (!existing) return { error: 'Job tidak ditemukan.', status: 404 };
    if (!['failed', 'cancelled'].includes(existing.status)) {
      return { error: 'Hanya job gagal atau dibatalkan yang dapat di-retry.', status: 409 };
    }
    if (existing.wordpress) return { error: 'Job sudah dipublikasikan; retry ditolak.', status: 409 };
    if ((existing.attempts || 0) >= (existing.maxAttempts || 3)) {
      return { error: 'Batas percobaan tercapai.', status: 409 };
    }
    await this.#updateJob(id, (job) => {
      job.status = 'pending';
      job.cancelRequested = false;
      job.error = '';
      job.progress = { percent: 0, message: 'Menunggu antrean ulang.' };
      // Tahap yang belum selesai diulang; tahap selesai dipertahankan untuk resume.
      for (const stage of job.stages || []) {
        if (stage.status === 'running' || stage.status === 'failed' || stage.status === 'pending') {
          stage.status = 'pending';
          stage.error = '';
          stage.startedAt = '';
          stage.finishedAt = '';
        }
      }
    });
    const updated = await this.get(id);
    this.kick();
    return { job: updated, status: 202 };
  }

  // Jalankan loop worker tanpa memblokir; timer tidak menahan proses.
  kick() {
    if (this.stopped || this.queued) return;
    this.queued = true;
    setImmediate(() => {
      this.queued = false;
      this.pump().catch((error) => {
        console.error('job worker error:', safeError(error));
      });
    });
  }

  async pump() {
    if (this.stopped) return;
    while (this.running.size < this.concurrency) {
      const data = await this.#loadData();
      const candidate = data.jobs.find((job) => job.status === 'pending' && !this.running.has(job.id) && !this.controllers.has(job.id));
      if (!candidate) return;
      this.#start(candidate.id);
    }
  }

  #start(id) {
    const controller = new AbortController();
    this.controllers.set(id, controller);
    this.running.add(id);
    this.#run(id, controller).catch((error) => {
      console.error('job run error:', safeError(error));
    }).finally(() => {
      this.running.delete(id);
      this.controllers.delete(id);
      if (!this.stopped) this.kick();
    });
  }

  async #setStage(id, name, patch) {
    return this.#updateJob(id, (job) => {
      const stages = Array.isArray(job.stages) ? job.stages : [];
      let stage = stages.find((item) => item.name === name);
      if (!stage) {
        stage = { name, status: 'pending', startedAt: '', finishedAt: '', error: '', summary: {} };
        stages.push(stage);
      }
      Object.assign(stage, patch);
      if (patch.summary !== undefined) stage.summary = patch.summary;
      job.stages = stages;
      if (patch.status === 'running') job.stage = name;
    });
  }

  async #run(id, controller) {
    const existing = await this.get(id);
    if (!existing) return;
    if (existing.cancelRequested) {
      await this.#updateJob(id, (job) => {
        job.status = 'cancelled';
        job.finishedAt = nowIso();
        job.progress = { percent: job.progress?.percent || 0, message: 'Dibatalkan.' };
      });
      return;
    }
    await this.#updateJob(id, (job) => {
      job.status = 'running';
      job.attempts = (job.attempts || 0) + 1;
      job.startedAt = job.startedAt || nowIso();
      job.error = '';
      job.progress = { percent: 2, message: 'Memulai...' };
    });
    const ctx = this.#context(id, controller.signal);
    let outcome;
    try {
      if (existing.type === 'workflow') {
        const runner = this.deps.runWorkflow;
        if (typeof runner !== 'function') throw new Error('Workflow runner belum tersedia.');
        outcome = await runner({ ...existing, attempts: existing.attempts + 1 }, ctx, this.deps);
      } else {
        const runner = this.deps.runGenerate;
        if (typeof runner !== 'function') throw new Error('Generate runner belum tersedia.');
        outcome = await runner({ ...existing, attempts: existing.attempts + 1 }, ctx, this.deps);
      }
      if (controller.signal.aborted) throw Object.assign(new Error('Dibatalkan.'), { code: 'aborted' });
      const awaiting = outcome?.awaitingApproval === true;
      await this.#updateJob(id, (job) => {
        if (outcome?.article !== undefined) job.articleAvailable = Boolean(outcome.article);
        job.usageId = outcome?.usageId || job.usageId || '';
        if (awaiting) {
          job.status = 'awaiting-approval';
          job.progress = { percent: clampInt(outcome.percent ?? 85, 0, 100, 85), message: outcome.message || 'Menunggu persetujuan.' };
        } else {
          job.status = 'completed';
          job.finishedAt = nowIso();
          job.progress = { percent: 100, message: outcome?.message || 'Selesai.' };
          job.stage = 'done';
          const reviewStage = (job.stages || []).find((stage) => stage.name === 'review');
          if (job.type === 'workflow' && reviewStage && reviewStage.status !== 'completed') reviewStage.status = 'completed';
        }
      });
    } catch (error) {
      const aborted = controller.signal.aborted || error?.code === 'aborted';
      const message = safeError(error);
      await this.#updateJob(id, (job) => {
        if (aborted || job.cancelRequested) {
          job.status = 'cancelled';
          job.error = '';
          job.progress = { percent: job.progress?.percent || 0, message: 'Dibatalkan.' };
        } else {
          job.status = 'failed';
          job.error = message;
          job.progress = { percent: job.progress?.percent || 0, message: 'Gagal: ' + message };
          for (const stage of job.stages || []) {
            if (stage.status === 'running') {
              stage.status = 'failed';
              stage.error = message;
              stage.finishedAt = nowIso();
            }
          }
        }
        job.finishedAt = nowIso();
      });
    }
  }

  #context(id, signal) {
    return {
      jobId: id,
      signal,
      artifact: () => this.artifact(id),
      saveArtifact: (data) => this.saveArtifact(id, data),
      setStage: (name, patch) => this.#setStage(id, name, patch),
      progress: (percent, message) => this.#updateJob(id, (job) => {
        job.progress = { percent: clampInt(percent, 0, 100, 0), message: cleanString(message, 200) };
      }),
      update: (mutator) => this.#updateJob(id, (job) => mutator(job)),
      getJob: () => this.get(id),
    };
  }

  // Publish eksplisit dengan gerbang approval dan lock idempoten.
  async publishJob(id, options = {}) {
    const deps = { ...this.deps, ...(options.deps || {}) };
    const job = await this.get(id);
    if (!job) return { error: 'Job tidak ditemukan.', status: 404 };
    if (job.wordpress?.postId) {
      return { job, wordpress: job.wordpress, alreadyPublished: true, status: 200 };
    }
    if (!['awaiting-approval', 'completed'].includes(job.status) && !options.force) {
      return { error: 'Job belum siap dipublikasikan.', status: 409 };
    }
    const mode = options.mode === 'publish' ? 'publish' : 'draft';
    if (mode === 'publish' && options.approved !== true) {
      return { error: 'Publikasi langsung memerlukan persetujuan eksplisit.', status: 403 };
    }
    const artifact = await this.artifact(id);
    if (!artifact?.article) return { error: 'Artikel belum tersedia untuk job ini.', status: 400 };
    const siteId = cleanString(options.siteId || job.siteId, 80);
    if (!siteId) return { error: 'siteId diperlukan untuk publish.', status: 400 };
    const sites = deps.sites;
    if (!sites || typeof sites.getWithPassword !== 'function') return { error: 'SiteStore tidak tersedia.', status: 500 };
    const site = await sites.getWithPassword(siteId);
    if (!site) return { error: 'Situs tidak ditemukan.', status: 404 };
    if (typeof deps.publishArticle !== 'function') return { error: 'Publisher tidak tersedia.', status: 500 };

    const article = normalizeArticle({
      id: id,
      markdown: artifact.article,
      focusKeyword: job.focusKeyword,
      slug: artifact.slug || job.focusKeyword || job.keyword,
      siteId,
      lang: job.brief?.lang,
      wordpress: job.wordpress,
    });
    const idempotencyKey = `${id}:${siteId}:${article.slug}`;
    const startedAt = nowIso();
    // Lock ditulis sebelum panggilan jaringan.
    await this.#updateJob(id, (draft) => {
      draft.status = 'publishing';
      draft.publishAttempt = {
        siteId,
        slug: article.slug,
        idempotencyKey,
        startedAt,
        mode,
        stageStatus: 'publishing',
      };
      draft.progress = { percent: 95, message: 'Mengirim ke WordPress...' };
    });
    await this.#setStage(id, 'publish', { status: 'running', startedAt, error: '' });
    try {
      const result = await deps.publishArticle(site, {
        markdown: artifact.article,
        title: article.title,
        excerpt: article.excerpt,
        slug: article.slug,
        status: mode,
        categories: options.categories,
        tags: options.tags,
        featuredMedia: options.featuredMedia,
        author: options.author,
      }, { postId: job.wordpress?.postId }, deps);
      const wordpress = {
        siteId,
        postId: result.postId,
        url: result.url || '',
        status: result.status || mode,
        publishedAt: nowIso(),
        slug: result.slug || article.slug,
      };
      await this.#updateJob(id, (draft) => {
        draft.wordpress = wordpress;
        draft.status = 'completed';
        draft.finishedAt = draft.finishedAt || nowIso();
        draft.progress = { percent: 100, message: 'Terpublikasi.' };
        draft.publishAttempt = { ...draft.publishAttempt, finishedAt: nowIso(), stageStatus: 'done' };
      });
      await this.#setStage(id, 'publish', { status: 'completed', finishedAt: nowIso(), summary: { postId: wordpress.postId, url: wordpress.url, status: wordpress.status } });
      return { job: await this.get(id), wordpress, status: 200 };
    } catch (error) {
      const message = safeError(error);
      const uncertain = ['network', 'aborted', 'invalid-response', 'http-error'].includes(error?.code)
        || (error?.code === undefined && !error?.status);
      await this.#updateJob(id, (draft) => {
        draft.error = message;
        draft.publishAttempt = { ...draft.publishAttempt, finishedAt: nowIso(), stageStatus: uncertain ? 'needs-reconcile' : 'failed' };
        draft.status = uncertain ? 'needs-reconcile' : 'failed';
        draft.progress = { percent: 95, message: uncertain ? 'Perlu rekonsiliasi publish.' : 'Publish gagal: ' + message };
      });
      await this.#setStage(id, 'publish', { status: 'failed', finishedAt: nowIso(), error: message });
      return { error: message, code: uncertain ? 'needs-reconcile' : (error?.code || 'publish-failed'), status: 502 };
    }
  }

  stop() {
    this.stopped = true;
    for (const controller of this.controllers.values()) controller.abort();
  }
}

function summarizeJob(job) {
  return {
    id: job.id,
    batchId: job.batchId,
    type: job.type,
    status: job.status,
    keyword: job.keyword,
    siteId: job.siteId,
    stage: job.stage,
    progress: job.progress,
    attempts: job.attempts,
    maxAttempts: job.maxAttempts,
    error: job.error,
    wordpress: job.wordpress || null,
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
    startedAt: job.startedAt,
    finishedAt: job.finishedAt,
  };
}

module.exports = {
  JobQueue,
  summarizeJob,
  normalizeBrief,
  JOB_STATUSES,
  ACTIVE_STATUSES,
  WORKFLOW_STAGES,
  envConcurrency,
  envMaxBatch,
};
