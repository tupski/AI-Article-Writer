'use strict';
// JsonStore durable: tulis atomik (tmp + fsync + rename), antrean tulis per file,
// karantina file rusak, dan helper direktori data.
const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');

const DEFAULT_DIR = path.join(__dirname, '..', 'data');
let tmpCounter = 0;

function resolveDataDir(override) {
  const raw = override || process.env.DATA_DIR || DEFAULT_DIR;
  return path.resolve(raw);
}

async function ensureDir(dir) {
  await fsp.mkdir(dir, { recursive: true, mode: 0o700 });
  try { await fsp.chmod(dir, 0o700); } catch {}
  return dir;
}

async function fsyncDir(dir) {
  let handle;
  try {
    handle = await fsp.open(dir, 'r');
    await handle.sync();
  } catch {
    // Direktori tidak dapat di-fsync pada sebagian platform (mis. Windows).
  } finally {
    try { await handle?.close(); } catch {}
  }
}

async function atomicWriteJson(file, value, options = {}) {
  const resolved = path.resolve(file);
  const dir = path.dirname(resolved);
  await ensureDir(dir);
  const tmp = path.join(dir, `.${path.basename(resolved)}.${process.pid}.${++tmpCounter}.tmp`);
  const payload = JSON.stringify(value, null, 2) + '\n';
  const flags = options.flag || 'wx';
  const handle = await fsp.open(tmp, flags, options.mode ?? 0o600);
  let closed = false;
  try {
    await handle.writeFile(payload, 'utf8');
    await handle.sync();
    await handle.close();
    closed = true;
    await fsp.rename(tmp, resolved);
    await fsyncDir(dir);
  } catch (error) {
    if (!closed) { try { await handle.close(); } catch {} }
    try { await fsp.unlink(tmp); } catch {}
    throw error;
  }
  return resolved;
}

// Antrean tulis per file: dua request tidak pernah menulis file yang sama bersamaan.
const fileQueues = new Map();

function enqueue(file, task) {
  const key = path.resolve(file);
  const previous = fileQueues.get(key) || Promise.resolve();
  const next = previous.catch(() => {}).then(task);
  fileQueues.set(key, next);
  next.catch(() => {}).finally(() => {
    if (fileQueues.get(key) === next) fileQueues.delete(key);
  });
  return next;
}

class JsonStore {
  constructor(options = {}) {
    this.dir = resolveDataDir(options.dataDir);
    this.cache = new Map();
    this.modes = new Map();
  }

  resolve(file) {
    return path.resolve(this.dir, file);
  }

  async init() {
    await ensureDir(this.dir);
    return this;
  }

  async #quarantine(resolved) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const target = `${resolved}.corrupt-${stamp}-${process.pid}-${++tmpCounter}`;
    try {
      await fsp.rename(resolved, target);
      console.error(`[store] File JSON rusak dikarantina: ${path.basename(resolved)}`);
    } catch (error) {
      console.error(`[store] Gagal mengarantina file rusak ${path.basename(resolved)}: ${error.code || 'error'}`);
    }
    return target;
  }

  async load(file, fallback, options = {}) {
    const resolved = this.resolve(file);
    if (this.cache.has(resolved)) return this.cache.get(resolved);
    if (options.mode) this.modes.set(resolved, options.mode);
    let data = structuredClone(fallback);
    try {
      const raw = await fsp.readFile(resolved, 'utf8');
      if (raw.trim()) {
        try {
          data = JSON.parse(raw);
        } catch {
          await this.#quarantine(resolved);
        }
      }
    } catch (error) {
      if (error.code !== 'ENOENT') {
        console.error(`[store] Gagal membaca ${path.basename(resolved)}: ${error.code || 'error'}`);
      }
    }
    this.cache.set(resolved, data);
    return data;
  }

  async save(file, value) {
    const resolved = this.resolve(file);
    this.cache.set(resolved, value);
    const mode = this.modes.get(resolved) || 0o600;
    return enqueue(resolved, () => atomicWriteJson(resolved, value, { mode }));
  }

  // Baca-ubah-tulis terserialisasi per file. fn boleh sinkron atau async.
  async update(file, updater, fallback = {}) {
    const resolved = this.resolve(file);
    return enqueue(resolved, async () => {
      let current;
      try {
        const raw = await fsp.readFile(resolved, 'utf8');
        current = raw.trim() ? JSON.parse(raw) : structuredClone(fallback);
      } catch (error) {
        if (error && error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
        if (error instanceof SyntaxError) await this.#quarantine(resolved);
        current = structuredClone(fallback);
      }
      const next = await updater(current);
      if (next === undefined) {
        this.cache.set(resolved, current);
        return current;
      }
      this.cache.set(resolved, next);
      await atomicWriteJson(resolved, next, { mode: this.modes.get(resolved) || 0o600 });
      return next;
    });
  }

  async remove(file) {
    const resolved = this.resolve(file);
    this.cache.delete(resolved);
    return enqueue(resolved, async () => {
      try { await fsp.unlink(resolved); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    });
  }
}

function createStore(options = {}) {
  return new JsonStore(options);
}

module.exports = {
  JsonStore,
  createStore,
  resolveDataDir,
  ensureDir,
  atomicWriteJson,
  fsyncDir,
};
