'use strict';
// Ledger token dan biaya. Hanya membaca usage yang dilaporkan provider.
// Bila provider tidak mengirim usage, token = null dan usageAvailable = false.
const crypto = require('node:crypto');
const { JsonStore } = require('./store');

const DEFAULT_PRICING = Object.freeze({ version: 1, currency: 'USD', entries: [] });

function deriveProvider(model) {
  if (typeof model !== 'string') return 'router';
  const value = model.trim();
  const slash = value.indexOf('/');
  if (slash > 0) return value.slice(0, slash).toLowerCase();
  return 'router';
}

function numberOrNull(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

// Ekstrak usage dari respons provider (JSON/SSE) atau dari bentuk ternormalisasi
// { inputTokens, outputTokens, totalTokens, usageAvailable }.
function extractUsage(payload) {
  if (payload && typeof payload === 'object'
    && ('inputTokens' in payload || 'outputTokens' in payload || 'totalTokens' in payload)
    && !payload.usage && !payload.response) {
    const normalized = {
      inputTokens: numberOrNull(payload.inputTokens),
      outputTokens: numberOrNull(payload.outputTokens),
      totalTokens: numberOrNull(payload.totalTokens),
    };
    const available = payload.usageAvailable !== false
      && (normalized.inputTokens !== null || normalized.outputTokens !== null || normalized.totalTokens !== null);
    return available
      ? { ...normalized, usageAvailable: true }
      : { inputTokens: null, outputTokens: null, totalTokens: null, usageAvailable: false };
  }
  const usage = payload && typeof payload === 'object' ? (payload.usage || payload.response?.usage) : null;
  if (!usage || typeof usage !== 'object') {
    return { inputTokens: null, outputTokens: null, totalTokens: null, usageAvailable: false };
  }
  const inputTokens = numberOrNull(usage.prompt_tokens ?? usage.input_tokens);
  const outputTokens = numberOrNull(usage.completion_tokens ?? usage.output_tokens);
  let totalTokens = numberOrNull(usage.total_tokens);
  const usageAvailable = inputTokens !== null || outputTokens !== null || totalTokens !== null;
  if (!usageAvailable) return { inputTokens: null, outputTokens: null, totalTokens: null, usageAvailable: false };
  if (totalTokens === null && inputTokens !== null && outputTokens !== null) totalTokens = inputTokens + outputTokens;
  return { inputTokens, outputTokens, totalTokens, usageAvailable: true };
}

function round6(value) {
  return Math.round(value * 1_000_000) / 1_000_000;
}

function costFor(usage, pricing = DEFAULT_PRICING) {
  if (!usage || usage.usageAvailable === false) return null;
  const inputTokens = numberOrNull(usage.inputTokens);
  const outputTokens = numberOrNull(usage.outputTokens);
  if (inputTokens === null && outputTokens === null) return null;
  const entries = Array.isArray(pricing?.entries) ? pricing.entries : [];
  const provider = usage.provider || deriveProvider(usage.model);
  const model = typeof usage.model === 'string' ? usage.model : '';
  const entry = entries.find((item) => item
    && typeof item.model === 'string' && item.model === model
    && (typeof item.provider === 'string' ? item.provider.toLowerCase() === String(provider).toLowerCase() : true));
  if (!entry) return null;
  const inputRate = numberOrNull(entry.inputPer1M);
  const outputRate = numberOrNull(entry.outputPer1M);
  if (inputRate === null && outputRate === null) return null;
  const inputCost = inputTokens !== null && inputRate !== null ? (inputTokens * inputRate) / 1_000_000 : 0;
  const outputCost = outputTokens !== null && outputRate !== null ? (outputTokens * outputRate) / 1_000_000 : 0;
  return round6(inputCost + outputCost);
}

function monthKey(date) {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

function validatePricing(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { error: 'Konfigurasi pricing tidak valid.' };
  const currency = typeof input.currency === 'string' && input.currency.trim() ? input.currency.trim().slice(0, 12) : 'USD';
  if (!Array.isArray(input.entries)) return { error: 'entries harus berupa array.' };
  if (input.entries.length > 500) return { error: 'Terlalu banyak entri pricing.' };
  const entries = [];
  for (const entry of input.entries) {
    if (!entry || typeof entry !== 'object') return { error: 'Entri pricing tidak valid.' };
    const provider = typeof entry.provider === 'string' ? entry.provider.trim().slice(0, 80) : '';
    const model = typeof entry.model === 'string' ? entry.model.trim().slice(0, 200) : '';
    if (!model) return { error: 'Model pada entri pricing wajib diisi.' };
    const inputPer1M = Number(entry.inputPer1M);
    const outputPer1M = Number(entry.outputPer1M);
    if (!Number.isFinite(inputPer1M) || inputPer1M < 0 || !Number.isFinite(outputPer1M) || outputPer1M < 0) {
      return { error: 'Tarif pricing harus angka non-negatif.' };
    }
    entries.push({ provider: provider || deriveProvider(model), model, inputPer1M: round6(inputPer1M), outputPer1M: round6(outputPer1M) });
  }
  return { pricing: { version: 1, currency, entries } };
}

class TokenLedger {
  constructor(options = {}) {
    this.store = options.store || new JsonStore({ dataDir: options.dataDir });
    this.pricingFile = options.pricingFile || 'pricing.json';
  }

  async getPricing() {
    const data = await this.store.load(this.pricingFile, structuredClone(DEFAULT_PRICING), { mode: 0o600 });
    return { version: 1, currency: typeof data.currency === 'string' ? data.currency : 'USD', entries: Array.isArray(data.entries) ? data.entries : [] };
  }

  async setPricing(input) {
    const validated = validatePricing(input);
    if (validated.error) return { error: validated.error, status: 400 };
    const pricing = { ...validated.pricing, version: 1 };
    await this.store.save(this.pricingFile, pricing);
    return { pricing, status: 200 };
  }

  usageFile(month) {
    return `usage/${month}.json`;
  }

  async recordUsage(input = {}) {
    const usage = extractUsage(input.usage || input);
    const at = input.at ? new Date(input.at) : new Date();
    if (Number.isNaN(at.getTime())) return null;
    const pricing = await this.getPricing();
    const model = typeof input.model === 'string' ? input.model : '';
    const provider = typeof input.provider === 'string' && input.provider ? input.provider : deriveProvider(model);
    const cost = costFor({ ...usage, model, provider }, pricing);
    const entry = {
      id: `use_${crypto.randomBytes(6).toString('hex')}`,
      at: at.toISOString(),
      provider,
      model,
      action: typeof input.action === 'string' ? input.action.slice(0, 80) : 'unknown',
      jobId: typeof input.jobId === 'string' ? input.jobId : '',
      batchId: typeof input.batchId === 'string' ? input.batchId : '',
      siteId: typeof input.siteId === 'string' ? input.siteId : '',
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      totalTokens: usage.totalTokens,
      usageAvailable: usage.usageAvailable,
      cost,
      currency: pricing.currency,
      priced: cost !== null,
    };
    const file = this.usageFile(monthKey(at));
    await this.store.update(file, (data) => {
      const next = data && typeof data === 'object' && Array.isArray(data.entries)
        ? data
        : { version: 1, updatedAt: '', entries: [] };
      next.version = 1;
      next.month = monthKey(at);
      next.updatedAt = new Date().toISOString();
      next.entries.push(entry);
      return next;
    }, { version: 1, entries: [] });
    return entry;
  }

  async listEntries(options = {}) {
    const from = options.from ? new Date(options.from) : null;
    const to = options.to ? new Date(options.to) : null;
    if (from && Number.isNaN(from.getTime())) return [];
    if (to && Number.isNaN(to.getTime())) return [];
    const now = new Date();
    const start = from || new Date(now.getFullYear(), now.getMonth(), 1);
    const end = to || now;
    const months = new Set();
    const cursor = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), 1));
    const last = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), 1));
    while (cursor <= last && months.size < 120) {
      months.add(monthKey(cursor));
      cursor.setUTCMonth(cursor.getUTCMonth() + 1);
    }
    const entries = [];
    for (const month of [...months].sort()) {
      const data = await this.store.load(this.usageFile(month), null, { mode: 0o600 });
      if (!data || !Array.isArray(data.entries)) continue;
      for (const entry of data.entries) {
        const time = Date.parse(entry.at);
        if (from && time < from.getTime()) continue;
        if (to && time > to.getTime()) continue;
        entries.push(entry);
      }
    }
    return entries;
  }

  async summarizeUsage(options = {}) {
    const entries = (await this.listEntries(options))
      .filter((entry) => !options.jobId || entry.jobId === options.jobId)
      .filter((entry) => !options.siteId || entry.siteId === options.siteId);
    const groupBy = ['day', 'provider', 'model', 'site'].includes(options.groupBy) ? options.groupBy : null;
    const timeZone = validateTimeZone(options.timeZone) || 'Asia/Jakarta';
    const totals = {
      calls: entries.length,
      usageAvailableCalls: entries.filter((entry) => entry.usageAvailable).length,
      usageUnavailableCalls: entries.filter((entry) => !entry.usageAvailable).length,
      inputTokens: sumNullable(entries.map((entry) => entry.inputTokens)),
      outputTokens: sumNullable(entries.map((entry) => entry.outputTokens)),
      totalTokens: sumNullable(entries.map((entry) => entry.totalTokens)),
      pricedCalls: entries.filter((entry) => entry.priced).length,
      unpricedCalls: entries.filter((entry) => !entry.priced).length,
      cost: round6(entries.reduce((sum, entry) => sum + (typeof entry.cost === 'number' ? entry.cost : 0), 0)),
      currency: entries.find((entry) => entry.currency)?.currency || 'USD',
    };
    const groups = [];
    if (groupBy) {
      const map = new Map();
      for (const entry of entries) {
        const key = groupBy === 'day'
          ? formatDay(entry.at, timeZone)
          : groupBy === 'provider' ? (entry.provider || 'router')
            : groupBy === 'model' ? (entry.model || '(tanpa model)')
              : (entry.siteId || '(tanpa situs)');
        const bucket = map.get(key) || {
          key, calls: 0, usageAvailableCalls: 0, inputTokens: null, outputTokens: null, totalTokens: null,
          pricedCalls: 0, unpricedCalls: 0, cost: 0,
        };
        bucket.calls++;
        if (entry.usageAvailable) bucket.usageAvailableCalls++;
        bucket.inputTokens = addNullable(bucket.inputTokens, entry.inputTokens);
        bucket.outputTokens = addNullable(bucket.outputTokens, entry.outputTokens);
        bucket.totalTokens = addNullable(bucket.totalTokens, entry.totalTokens);
        if (entry.priced) { bucket.pricedCalls++; bucket.cost += entry.cost || 0; } else bucket.unpricedCalls++;
        map.set(key, bucket);
      }
      for (const bucket of map.values()) {
        bucket.cost = round6(bucket.cost);
        groups.push(bucket);
      }
      groups.sort((a, b) => String(a.key).localeCompare(String(b.key)));
    }
    return {
      from: options.from || null,
      to: options.to || null,
      jobId: options.jobId || null,
      siteId: options.siteId || null,
      groupBy,
      timeZone,
      totals,
      groups,
      note: 'Token hanya diambil dari usage yang dilaporkan provider. Biaya hanya dihitung dari pricing.json yang dikonfigurasi; nilai yang tidak tersedia ditampilkan null, bukan nol karangan.',
    };
  }
}

function sumNullable(values) {
  if (!values.length || !values.some((value) => typeof value === 'number')) return null;
  return values.reduce((sum, value) => sum + (typeof value === 'number' ? value : 0), 0);
}

function addNullable(current, value) {
  if (typeof value !== 'number') return current;
  return (current || 0) + value;
}

function validateTimeZone(timeZone) {
  if (typeof timeZone !== 'string' || !timeZone.trim()) return null;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: timeZone.trim() });
    return timeZone.trim();
  } catch {
    return null;
  }
}

function formatDay(iso, timeZone) {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
  } catch {
    return String(iso).slice(0, 10);
  }
}

module.exports = {
  TokenLedger,
  extractUsage,
  costFor,
  validatePricing,
  deriveProvider,
  validateTimeZone,
  DEFAULT_PRICING,
};
