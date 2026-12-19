
'use strict';
// Artikel AI — generator artikel pakai AI (OpenAI-compatible) + sumber berita terbaru.
// Zero dependency. Node 18+.
const http = require('http');
const https = require('https');
const { createHash, timingSafeEqual } = require('node:crypto');
const dns = require('node:dns/promises');
const { BlockList, isIP } = require('node:net');
const fs = require('fs');
const path = require('path');

try {
  for (const line of fs.readFileSync(path.join(__dirname, '.env'), 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
} catch {}

const CFG = {
  host: process.env.HOST || '127.0.0.1',
  port: +process.env.PORT || 3000,
  base: (process.env.ROUTER_BASE_URL || 'https://9router.artupski.com/v1').replace(/\/+$/, ''),
  key: process.env.ROUTER_API_KEY || '',
  model: process.env.DEFAULT_MODEL || '',
  password: process.env.APP_PASSWORD || '',
  maxTokens: /^\d+$/.test(process.env.MAX_TOKENS || '') && Number.isSafeInteger(Number(process.env.MAX_TOKENS)) ? Number(process.env.MAX_TOKENS) : null,
  providers: [...new Set((process.env.SEARCH_PROVIDERS ?? 'searxng,bing,google').split(',').map((name) => name.trim().toLowerCase()))],
  searx: (process.env.SEARXNG_URL || '').replace(/\/+$/, ''),
};

const UA = 'Mozilla/5.0 (compatible; ArtikelAI/1.0)';
const clamp = (n, a, b) => Math.min(b, Math.max(a, n));

/* ---------- util teks / RSS ---------- */
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const decodeEntities = (s) =>
  s
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&(amp|lt|gt|quot|apos|nbsp);/g, (_, k) => ENT[k]);
const cdata = (s) => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
const stripTags = (s) => decodeEntities(decodeEntities(cdata(s)).replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();

function tag(block, name) {
  const m = block.match(new RegExp('<' + name + '(?:\\s[^>]*)?>([\\s\\S]*?)</' + name + '>', 'i'));
  return m ? cdata(m[1]).trim() : '';
}
const rssItems = (xml) => [...xml.matchAll(/<item>([\s\S]*?)<\/item>/gi)].map((m) => m[1]);
const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };

function webUrl(value) {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url : null;
  } catch { return null; }
}

function parseBing(xml) {
  return rssItems(xml)
    .map((b) => {
      let link = decodeEntities(tag(b, 'link'));
      try {
        const real = new URL(link).searchParams.get('url');
        if (real) link = real;
      } catch {}
      return {
        title: stripTags(tag(b, 'title')),
        url: link,
        source: stripTags(tag(b, 'News:Source')) || hostOf(link),
        date: tag(b, 'pubDate'),
        snippet: stripTags(tag(b, 'description')),
      };
    })
    .filter((x) => x.title && x.url);
}

function parseGoogle(xml) {
  return rssItems(xml)
    .map((b) => {
      let title = stripTags(tag(b, 'title'));
      const source = stripTags(tag(b, 'source'));
      if (source && title.endsWith(' - ' + source)) title = title.slice(0, -(source.length + 3));
      const sourceUrl = b.match(/<source\b[^>]*\surl\s*=\s*(["'])(.*?)\1/i)?.[2];
      return { title, url: decodeEntities(tag(b, 'link')), source, publisherHostname: webUrl(decodeEntities(sourceUrl || ''))?.hostname || null, date: tag(b, 'pubDate'), snippet: '' };
    })
    .filter((x) => x.title && x.url);
}

/* ---------- pencarian berita ---------- */
async function httpGet(url, ms = 10000) {
  const r = await fetch(url, {
    headers: { 'User-Agent': UA, 'Accept-Language': 'id,en;q=0.8' },
    signal: AbortSignal.timeout(ms),
    redirect: 'follow',
  });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r;
}

async function searchSearx(q, lang, days) {
  const range = days <= 1 ? 'day' : days <= 7 ? 'week' : 'month';
  const u = `${CFG.searx}/search?q=${encodeURIComponent(q)}&format=json&categories=news&language=${lang}&time_range=${range}`;
  const j = await (await httpGet(u)).json();
  if (!Array.isArray(j?.results)) throw new Error('Respons JSON tidak valid');
  return j.results.filter((r) => typeof r?.title === 'string' && r.title.trim() && webUrl(r.url)).map((r) => ({
    title: r.title,
    url: r.url,
    source: hostOf(r.url),
    date: typeof r.publishedDate === 'string' ? r.publishedDate : '',
    snippet: typeof r.content === 'string' ? r.content : '',
    engines: [...new Set([...(Array.isArray(r.engines) ? r.engines : []), r.engine]
      .filter((engine) => typeof engine === 'string').map((engine) => engine.trim()).filter(Boolean))],
  }));
}

async function searchBing(q, lang, days) {
  const mkt = lang === 'en' ? 'en-US' : 'id-ID';
  const interval = days <= 7 ? 8 : 9;
  const u = `https://www.bing.com/news/search?q=${encodeURIComponent(q)}&format=rss&setmkt=${mkt}&setlang=${lang}`;
  try {
    const results = parseBing(await (await httpGet(`${u}&qft=interval%3d%22${interval}%22`)).text());
    if (results.length) return results;
  } catch {}
  return parseBing(await (await httpGet(u)).text());
}

async function searchGoogle(q, lang, days) {
  const gl = lang === 'en' ? 'US' : 'ID';
  const u = `https://news.google.com/rss/search?q=${encodeURIComponent(q + ' when:' + days + 'd')}&hl=${lang}&gl=${gl}&ceid=${gl}:${lang}`;
  return parseGoogle(await (await httpGet(u)).text());
}

async function searchNews(q, lang = 'id', days = 14) {
  const providers = new Map([['bing', searchBing], ['google', searchGoogle]]);
  if (CFG.searx) providers.set('searxng', searchSearx);
  const cutoff = Date.now() - days * 86_400_000;
  const errors = [];
  for (const name of CFG.providers) {
    const fn = providers.get(name);
    if (!fn) continue;
    try {
      const raw = await fn(q, lang, days);
      const seen = new Set();
      const results = raw
        .filter((r) => webUrl(r.url))
        .map((r) => {
          const d = new Date(r.date);
          const publisherHostname = name === 'google' ? r.publisherHostname : webUrl(r.url).hostname;
          return { ...r, publisherHostname, date: isNaN(d) ? '' : d.toISOString() };
        })
        .filter((r) => !r.date || Date.parse(r.date) >= cutoff)
        .filter((r) => (seen.has(r.url) ? false : seen.add(r.url)))
        .slice(0, 15);
      if (results.length) return { provider: name, fallback: errors.length > 0, results, errors };
      errors.push(`${name}: kosong`);
    } catch {
      errors.push(`${name}: pencarian gagal`);
    }
  }
  return { provider: null, fallback: false, results: [], errors };
}

/* ---------- ekstraksi isi artikel ---------- */
const blockedIPv4 = new BlockList();
for (const [ip, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3],
]) blockedIPv4.addSubnet(ip, bits);

const globalIPv6 = new BlockList();
globalIPv6.addSubnet('2000::', 3, 'ipv6');
const blockedIPv6 = new BlockList();
for (const [ip, bits] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]]) {
  blockedIPv6.addSubnet(ip, bits, 'ipv6');
}

function isPublicAddress({ address, family }) {
  if (typeof address !== 'string' || !family || isIP(address) !== family || address.includes('%')) return false;
  return family === 4 ? !blockedIPv4.check(address) :
    globalIPv6.check(address, 'ipv6') && !blockedIPv6.check(address, 'ipv6');
}

function requestArticle(url, options, onResponse) {
  return (url.protocol === 'https:' ? https : http).get(url, options, onResponse);
}

async function fetchArticle(url, { lookup = dns.lookup, request = requestArticle } = {}) {
  const signal = AbortSignal.timeout(8000);
  for (let hop = 0; hop <= 3; hop++) {
    signal.throwIfAborted();
    const hostname = url.hostname.replace(/^\[|\]$/g, '');
    const canonical = hostname.replace(/\.$/, '');
    if (!/^https?:$/.test(url.protocol) || url.username || url.password ||
        /(^|\.)(localhost|local|internal|google\.com)$/i.test(canonical)) return '';
    const family = isIP(hostname);
    const answers = family ? [{ address: hostname, family }] :
      await new Promise((resolve, reject) => {
        const abort = () => reject(signal.reason);
        signal.addEventListener('abort', abort, { once: true });
        Promise.resolve().then(() => lookup(hostname, { all: true })).then(resolve, reject)
          .finally(() => signal.removeEventListener('abort', abort));
      });
    signal.throwIfAborted();
    if (!answers.length || !answers.every(isPublicAddress)) return '';
    const pinned = answers[0];
    const result = await new Promise((resolve, reject) => {
      const req = request(url, {
        agent: false,
        family: pinned.family,
        signal,
        // Keep URL hostname for Host and TLS verification; never resolve it again.
        lookup: (_hostname, options, callback) => options.all ?
          callback(null, [pinned]) : callback(null, pinned.address, pinned.family),
        headers: { 'User-Agent': UA, 'Accept-Language': 'id,en;q=0.8', 'Accept-Encoding': 'identity' },
      }, (res) => {
        res.on('error', reject);
        if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
          res.destroy();
          return resolve({ location: res.headers.location });
        }
        if (res.statusCode < 200 || res.statusCode >= 300 ||
            !/^(text\/html|application\/xhtml\+xml)(\s*;|$)/i.test(res.headers['content-type'] || '')) {
          res.destroy();
          return resolve({ html: '' });
        }
        let size = 0;
        const chunks = [];
        res.on('data', (chunk) => {
          size += chunk.length;
          if (size > 1_500_000) {
            resolve({ html: '' });
            res.destroy();
          } else chunks.push(chunk);
        });
        res.on('end', () => resolve({ html: Buffer.concat(chunks).toString('utf8') }));
      });
      req.on('error', reject);
    });
    if (!result.location) return result.html;
    url = new URL(result.location, url);
  }
  return '';
}

function extractText(html) {
  html = html.replace(/<(script|style|noscript|svg|nav|header|footer|aside|form|iframe)\b[\s\S]*?<\/\1>/gi, ' ');
  const art = html.match(/<article\b[\s\S]*?<\/article>/i);
  const scope = art ? art[0] : html;
  const ps = [...scope.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)].map((m) => stripTags(m[1])).filter((t) => t.length > 50);
  return ps.join('\n').slice(0, 4000);
}

async function extractOne(url, dependencies) {
  try {
    if (typeof url !== 'string') return { url, text: '' };
    return { url, text: extractText(await fetchArticle(new URL(url), dependencies)) };
  } catch {
    return { url, text: '' };
  }
}

/* ---------- prompt ---------- */
const TONES = new Set(['netral', 'santai', 'formal', 'opini']);
const COMMON_MEDIA = 'kompas,detik,cnn indonesia,cnbc indonesia,katadata,bisnis.com,antara,tempo,liputan6,kumparan,tribun,viva,republika,merdeka,okezone,wartabanjar,journalarta,bloomberg technoz,harianjogja,metrotv'.split(',');
const selectedSources = (b) => (Array.isArray(b.sources) ? b.sources : []).slice(0, 8).filter((s) => s && typeof s === 'object');
const targetWords = (b) => clamp(+b.words || 1200, 200, 5000);

function sourceBlocklist(sources) {
  return [...new Set([...COMMON_MEDIA, ...sources.flatMap((s) => [s.source, hostOf(s.url)])]
    .filter((name) => typeof name === 'string' && name.trim())
    .map((name) => name.trim().toLowerCase()))].sort((a, b) => b.length - a.length);
}

function mediaPattern(name, flags) {
  const literal = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
  return new RegExp(`(?<![\\p{L}\\p{N}_])${literal}(?![\\p{L}\\p{N}_])`, flags);
}

function urlPattern(flags) {
  return new RegExp(String.raw`(?:<(?=(?:https?:\/\/|www\.))|\b)(?:https?:\/\/|www\.)[^\s<>\[\]()]+>?`, flags);
}

function sanitizeOutput(text) {
  const clean = [];
  let skip = false;
  for (const line of text.split(/\r?\n/)) {
    if (/^ {0,3}#{1,6}[ \t]+/.test(line)) {
      skip = /^ {0,3}##[ \t]+(?:sumber(?: berita)?|referensi|daftar pustaka)(?:[ \t]*:)?(?:[ \t]+#+)?[ \t]*$/i.test(line);
    }
    if (!skip) clean.push(line);
  }
  return clean.join('\n')
    .replace(/!?\[[^\]\n]*\]\((?:[^()\n]|\([^()\n]*\))*\)|\[[^\]\n]+\]\[[^\]\n]*\]|^ {0,3}\[[^\]\n]+\]:[ \t]+.*$/gm, '')
    .replace(urlPattern('gi'), '').replace(/\[S\d+\]/gi, '').replace(/^[ \t]+$/gm, '').trim();
}

function splitArticle(text) {
  const clean = text.replace(/\r\n?/g, '\n').trim();
  const heading = clean.match(/^#[ \t]+([^\n]+)\n?/);
  const lines = clean.slice(heading?.[0].length || 0).split('\n');
  const legacy = heading && lines[0]?.match(/^META:[ \t]*(.*)$/i);
  if (legacy) lines.shift();
  let excerpt = '';
  const body = lines.filter((line) => {
    const match = line.match(/^[ \t]*EXCERPT:[ \t]*(.*)$/i);
    if (!match) return true;
    if (!excerpt) excerpt = match[1].trim();
    return false;
  }).join('\n').trim();
  return { title: heading?.[1].trim() || '', body, excerpt: excerpt || legacy?.[1].trim() || '' };
}

function formatArticle({ title, body, excerpt }) {
  return [title && `# ${title}`, body, excerpt && `EXCERPT: ${excerpt}`].filter(Boolean).join('\n\n');
}

function countBodyWords(body) {
  const plain = body.replace(/(?<=[\p{L}\p{N}]-)\*([^*\n]+)\*|\*([^*\n]+)\*(?=-[\p{L}\p{N}])/gu, (_, after, before) => after ?? before);
  return (plain.match(/[\p{L}\p{N}]+(?:[-'][\p{L}\p{N}]+)*/gu) || []).length;
}

function normalizeItalics(text, terms = []) {
  if (!terms.length) return text;
  const words = [...new Set(terms)].sort((a, b) => b.length - a.length)
    .map((term) => term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '[ \\t]+')).join('|');
  const tokens = new RegExp(`(?<![\\p{L}\\p{N}_./@-])(?:(di|ke|meng|men|mem|me|ber|ter)-?)?(${words})(?:-?(nya|kan|lah))?(?![\\p{L}\\p{N}_/@-]|\\.[\\p{L}\\p{N}])`, 'giu');
  const protectedSpans = /^(?: {0,3})(?:`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^ {0,3}(?:`{3,}|~{3,})[ \t]*$|(?![\s\S]))|`+[^`\n]+`+|\*{1,3}[^*\n]+\*{1,3}|\b_{1,2}[^_\n]+_{1,2}\b|!?\[[^\n\]]*\]\([^\n)]*\)|https?:\/\/[^\s<>]+|<[^>\n]+>|\b(?:Google Cloud|Windows Server|SQL Server|Cloud Backup|Biznet Gio|Neo Object Storage)\b/gim;
  const quotations = /"(?:\\[^\r\n]|[^"\\\r\n])*"|“[^”\r\n]*”/g;
  const spans = [...text.matchAll(protectedSpans), ...text.matchAll(quotations)]
    .map((match) => [match.index, match.index + match[0].length]);
  return text.replace(tokens, (full, prefix, term, suffix, offset) => {
    if (spans.some(([start, end]) => offset < end && offset + full.length > start)) return full;
    if (term !== term.toLowerCase() && (term.slice(1) !== term.slice(1).toLowerCase() ||
      !/(?:^|\n|[.!?][ \t]+)[ \t]*(?:#{1,6}[ \t]+|(?:META|EXCERPT):[ \t]*|[-*+][ \t]+)?$/i.test(text.slice(0, offset)))) return full;
    return `${prefix ? `${prefix}-` : ''}*${term}*${suffix ? `-${suffix}` : ''}`;
  });
}

function parseSkill(text, id = '') {
  const header = text.match(/^\uFEFF?---[ \t]*\r?\n([\s\S]*?)^---[ \t]*(?:\r?\n|$)/m);
  const metadata = (key) => header?.[1].match(new RegExp(`^${key}:[ \\t]*(.*)$`, 'm'))?.[1].trim() || '';
  const skill = { id, name: metadata('name') || id, description: metadata('description'), prompt: '', bans: [], italics: [], diagnostics: [] };
  const body = header?.index === 0 ? text.slice(header[0].length) : text;
  const prompt = [];
  let section = '';
  for (const line of body.split(/\r?\n/)) {
    const heading = line.match(/^#{1,2}\s+(.+?)\s*$/);
    if (heading) {
      const name = heading[1].toLowerCase();
      section = name === 'ban' || name === 'italic' ? name : '';
      if (section) continue;
    }
    if (!section) { prompt.push(line); continue; }
    const item = line.match(/^\s*[-*]\s+(.+?)\s*$/)?.[1];
    if (!item) continue;
    if (section === 'italic') skill.italics.push(item);
    else {
      try { skill.bans.push(new RegExp(item, 'im')); }
      catch (error) { skill.diagnostics.push({ pattern: item, message: error.message }); }
    }
  }
  skill.prompt = prompt.join('\n').trim();
  return skill;
}

async function loadSkills() {
  const dir = path.join(__dirname, 'skills');
  const entries = await fs.promises.readdir(dir, { withFileTypes: true }).catch((error) => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  return Promise.all(entries.filter((entry) => entry.isFile() && /^[\w-]+\.md$/.test(entry.name))
    .map((entry) => entry.name).sort().map(async (name) =>
      parseSkill(await fs.promises.readFile(path.join(dir, name), 'utf8'), name.slice(0, -3))));
}

function selectSkills(ids, catalog) {
  const known = new Map(catalog.map((skill) => [skill.id, skill]));
  return [...new Set(Array.isArray(ids) ? ids : [])].filter((id) => known.has(id)).slice(0, 5).map((id) => known.get(id));
}

function detectViolations(text, blocklist = [], skills = []) {
  const names = [...new Set(blocklist)].filter((name) => name && mediaPattern(name, 'iu').test(text));
  const phrases = text.match(/\b(?:dilansir|dikutip dari|sumber yang tersedia|laporan yang dirujuk|pemberitaan|kami|para pembaca)\b/gi) || [];
  const attributions = text.match(/\b[mM]enurut[ \t]+\p{Lu}[\p{L}\p{M}]*/gu) || [];
  const bans = skills.flatMap((skill) => skill.bans.flatMap((pattern) => {
    const match = pattern.exec(text);
    return match ? [JSON.stringify(match[0].slice(0, 120))] : [];
  }));
  const dashCount = (text.match(/—/g) || []).length;
  if (dashCount > 2 && skills.some((skill) => skill.id === 'antislop')) bans.push(`Tanda pisah panjang (—): ${dashCount}, maksimal 2`);
  return [...new Set([...names, ...phrases.map((phrase) => phrase.toLowerCase()), ...attributions, ...(urlPattern('i').test(text) ? ['URL'] : []), ...bans])];
}

function scrubMaterial(text, blocklist) {
  let clean = sanitizeOutput(String(text ?? ''));
  for (const name of blocklist) {
    if (!name.includes('.')) {
      const domain = mediaPattern(name, 'giu').source + '(?:\\.[a-z]{2,})+';
      clean = clean.replace(new RegExp(domain, 'giu'), '');
    }
    clean = clean.replace(mediaPattern(name, 'giu'), '');
  }
  return clean.replace(/^\s*[-–—|:]+\s*|\s*[-–—|:]+\s*$/g, '').replace(/[ \t]{2,}/g, ' ').trim();
}

function buildMessages(b, rewrite, skills = []) {
  const skillBlocks = skills.map(({ name, prompt }) => `SKILL: ${name}\n${prompt}`).join('\n\n');
  const english = b.lang === 'en';
  const extend = b.mode === 'extend' && !rewrite;
  const today = new Date().toLocaleDateString(english ? 'en-US' : 'id-ID', {
    timeZone: 'Asia/Jakarta', day: 'numeric', month: 'long', year: 'numeric',
  });
  const words = targetWords(b);
  const sources = selectedSources(b);
  const blocklist = sourceBlocklist(sources);
  const angle = b.angle === 'berita'
    ? 'Jelaskan apa yang terjadi dengan jernih dan berurutan, tetap dengan aturan 1 sampai 6 dan tetap bicara ke satu pembaca.'
    : 'Ini bukan rangkuman berita. Kronologi maksimal 20% dari panjang artikel. Susun berdasarkan apa artinya buat kamu dan apa yang bisa kamu lakukan; fakta dipakai sebagai bukti. Buka dengan situasi yang dialami pembaca, bukan dengan tanggal.';
  const material = sources.map((s, i) => {
    const title = scrubMaterial(s.title, blocklist);
    const text = typeof s.text === 'string' ? s.text : '';
    const body = scrubMaterial(text.length > 200 ? text : s.snippet || text, blocklist).slice(0, 4000);
    const time = s.date ? Date.parse(s.date) : NaN;
    const date = Number.isFinite(time) ? new Date(time).toISOString().slice(0, 10) : 'tanggal tidak diketahui';
    return `[Bahan ${i + 1}] (${date})\nIsi: ${[title, body].filter(Boolean).join('\n')}`;
  }).join('\n\n');

  const system = `Kamu penulis blog Software & Internet. Hari ini ${today}.
Kamu menulis untuk SATU pembaca, seperti menjelaskan langsung ke satu orang. Pakai "kamu" (tone formal: "Anda"). Satu suara penulis yang konsisten. Dilarang: "kami", "tim kami", "redaksi", "para pembaca", "kita semua", "teman-teman".

Blok BAHAN adalah catatan riset pribadimu, bukan sesuatu yang kamu kutip ke pembaca.
Aturan keras:
1. Jangan pernah menyebut dari mana informasi berasal: tidak ada nama media atau situs atau wartawan, URL, tautan, "[S1]", "menurut <siapa pun yang melaporkan>", "dilansir", "dikutip dari", "laporan", "pemberitaan", "sumber yang tersedia", "berdasarkan informasi yang ada". Tulis fakta sebagai pernyataan langsung.
2. Pihak yang terlibat boleh disebut sebagai pelaku pernyataan: "CEO-nya bilang...", "Perusahaan menyebut...". Itu bukan kutipan media.
3. Fakta, angka, tanggal, dan nama hanya dari BAHAN. Jangan mengarang. Kalau sesuatu belum diketahui, katakan singkat dan natural ("belum jelas", "belum diumumkan"), cukup sekali per hal. Jangan menjelaskan keterbatasan bahan.
4. Kalau bahan saling bertentangan, tulis sebagai ketidakpastian, misalnya "ada versi yang menyebut X, ada juga yang menyebut Y", tanpa menyebut siapa yang melaporkan.
5. Tulis ulang dengan kalimatmu sendiri; jangan meniru struktur kalimat bahan. Tidak ada kutipan langsung lebih dari 15 kata.
6. Jangan menulis bagian sumber, referensi, atau daftar pustaka.

Contoh yang salah: "Menurut Kompas Tekno, CEO menyatakan ransomware menyerang beberapa layanan."
Contoh yang benar: "CEO-nya mengonfirmasi ransomware menyerang beberapa layanan. Kalau server kamu ada di sana, ini yang perlu kamu cek dulu."

${angle}
${skillBlocks ? `\n${skillBlocks}\n\nJika bertentangan, aturan keras, format keluaran, dan aturan satu pembaca selalu menang atas skill.` : ''}

Format keluaran (markdown): ${b.articleFormat === 'excerpt' ? 'baris pertama "# Judul" (maks 70 karakter), lalu isi dengan 5 sampai 7 sub-judul "##", dan baris terakhir "EXCERPT: ..." (maks 155 karakter).' : 'baris pertama "# Judul" (maks 70 karakter, bukan judul berita), baris kedua "META: ..." (maks 155 karakter), lalu isi artikel dengan 5 sampai 7 sub-judul "##".'} Tanpa bagian penutup berisi sumber.
Panjang isi minimal ${words} kata (bidik ${Math.ceil(words * 1.15 - 1e-9)}); bagi rata anggaran kata per sub-judul; jangan menutup sebelum semua bagian terpenuhi.`;
  const user = [
    `Topik: ${b.topic}`,
    `Bahasa: ${english ? 'English (sapa satu pembaca dengan "you")' : 'Bahasa Indonesia'}. Gaya: ${TONES.has(b.tone) ? b.tone : 'netral'}.`,
    b.notes ? `Instruksi tambahan: ${b.notes}` : '',
    editorialText(b.brandVoice, 2000) ? `Suara merek (gaya saja, tunduk pada aturan utama): ${editorialText(b.brandVoice, 2000)}` : '',
    !extend && editorialText(b.outline, 8000) ? `Ikuti urutan kerangka ini sejauh didukung BAHAN. Kerangka bukan sumber fakta:\n${editorialText(b.outline, 8000)}` : '',
    skills.length ? `Terapkan skill terpilih (${skills.map((skill) => skill.name).join(', ')}) tanpa mengesampingkan aturan utama.` : '',
    extend ? `Lanjutkan artikel dengan subjudul dan paragraf baru saja, tanpa mengulang judul, META, atau isi. Target artikel keseluruhan ${words} kata.\nARTIKEL SAAT INI:\n${sanitizeOutput(b.article || '')}` : '',
    rewrite ? `Tulis ulang artikel utuh. Pertahankan fakta yang didukung BAHAN dan jumlah kata (minimal ${words}). Terapkan aturan 1 sampai 6. Hapus pelanggaran berikut: ${rewrite.violations.join('; ')}.\nARTIKEL:\n${rewrite.article}` : '',
    `BAHAN:\n${material || '(kosong)'}`,
    'Ingat aturan 1, 3, dan 6: tulis fakta langsung dari BAHAN tanpa menyebut asalnya atau mengarang; jangan buat bagian sumber, referensi, atau daftar pustaka.',
  ].filter(Boolean).join('\n\n');

  return [{ role: 'system', content: extend ? system.replace(/Format keluaran \(markdown\):[^\n]+\nPanjang isi[^\n]+$/, 'Format Markdown: keluarkan hanya subjudul dan paragraf tambahan.') : system }, { role: 'user', content: user }];
}

/* ---------- HTTP ---------- */
function send(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(obj));
}

function readBody(req, limit = 1_000_000) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(new Error('Body terlalu besar')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); }
      catch { reject(new Error('JSON tidak valid')); }
    });
    req.on('error', reject);
  });
}

async function generate(res, b, fetchRouter = fetch) {
  const model = b.model || CFG.model;
  if (!model) return send(res, 400, { error: 'Model belum dipilih' });
  if (!b.topic || !String(b.topic).trim()) return send(res, 400, { error: 'Topik kosong' });

  if (b.mode === 'extend' && (typeof b.article !== 'string' || !b.article.trim())) {
    return send(res, 400, { error: 'Artikel kosong' });
  }
  const ac = new AbortController();
  res.on('close', () => ac.abort());

  const askRouter = (messages) => fetchRouter(CFG.base + '/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(CFG.key ? { Authorization: 'Bearer ' + CFG.key } : {}) },
      body: JSON.stringify({
        model,
        messages,
        stream: true,
        temperature: clamp(+b.temperature || 0.6, 0, 1.5),
        ...(CFG.maxTokens === 0 ? {} : { max_tokens: CFG.maxTokens ?? clamp(Math.round((+b.words || 1200) * 2.5) + 800, 1000, 16000) }),
      }),
      signal: ac.signal,
    });
  let up;
  let skills = [];
  try {
    if (Array.isArray(b.skills) && b.skills.length) skills = selectSkills(b.skills, await loadSkills());
    up = await askRouter(buildMessages(b, null, skills));
  } catch (e) {
    return send(res, 502, { error: 'Gagal konek ke router: ' + e.message });
  }
  if (!up.ok) {
    const t = await up.text().catch(() => '');
    return send(res, 502, { error: `Router ${up.status}: ${t.slice(0, 500)}` });
  }
  if (!/^text\/event-stream(?:\s*;|$)/i.test(up.headers.get('content-type') || '')) {
    await up.body?.cancel().catch(() => {});
    return send(res, 502, { error: 'Router tidak mengirim respons SSE.' });
  }
  res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache', 'X-Accel-Buffering': 'no' });
  try {
    if (b.enforce !== true && !skills.length) {
      if (up.body) for await (const chunk of up.body) res.write(chunk);
    } else {
      const emit = (name, data) => res.write(`event: ${name}\ndata: ${JSON.stringify(data)}\n\n`);
      const blocklist = sourceBlocklist(selectedSources(b));
      const minWords = Math.ceil(targetWords(b) * 0.95);
      const count = (text) => (text.replace(/^META:.*$/im, '').match(/[\p{L}\p{N}]+(?:[-'][\p{L}\p{N}]+)*/gu) || []).length;
      const structured = b.articleFormat === 'excerpt';
      const normalize = (text) => formatArticle(splitArticle(sanitizeOutput(text)));
      const wordCount = structured ? (text) => countBodyWords(splitArticle(text).body) : count;
      const append = (article, part) => {
        if (!structured) return sanitizeOutput([article, part].filter(Boolean).join('\n\n'));
        const base = splitArticle(sanitizeOutput(article));
        const addition = splitArticle(sanitizeOutput(part));
        return formatArticle({ ...base, body: [base.body, addition.body].filter(Boolean).join('\n\n') });
      };
      const draft = await collectArticle(up, (msg) => emit('message', msg));
      let article = b.mode === 'extend' ? append(b.article, draft) : structured ? normalize(draft) : sanitizeOutput(draft);
      let warning = '';
      if (b.autoExtend === true && b.mode !== 'extend' && wordCount(article) < targetWords(b)) {
        emit('status', { message: 'Memperpanjang artikel...' });
        try {
          const more = await askRouter(buildMessages({ ...b, mode: 'extend', article }, null, skills));
          article = append(article, await collectArticle(more));
        } catch (e) {
          if (ac.signal.aborted) throw e;
          warning = 'Perpanjangan otomatis gagal.';
        }
      }
      let violations = detectViolations(article, blocklist, skills);
      if (violations.length && !ac.signal.aborted) {
        emit('status', { message: skills.length ? 'Merapikan artikel berdasarkan pelanggaran...' : 'Merapikan (hapus sebutan sumber)...' });
        try {
          const replacement = await collectArticle(await askRouter(buildMessages(b, { article, violations }, skills)));
          const rewritten = structured ? normalize(replacement) : sanitizeOutput(replacement);
          if (wordCount(rewritten) >= minWords) article = rewritten;
          else warning = [warning, 'Hasil rewrite di bawah 95% target; draf sebelumnya dipertahankan.'].filter(Boolean).join(' ');
        } catch (e) {
          if (ac.signal.aborted) throw e;
          warning = [warning, 'Rewrite gagal; draf sebelumnya dipertahankan.'].filter(Boolean).join(' ');
        }
        violations = detectViolations(article, blocklist, skills);
      }
      article = normalizeItalics(article, skills.flatMap((skill) => skill.italics));
      emit('article', { article, violations, warning });
      res.write('data: [DONE]\n\n');
    }
  } catch {
    if (!res.destroyed) res.write('\n\nevent: error\ndata: {"error":"Aliran router terputus."}\n\n');
  }
  res.end();
}

async function collectArticle(up, onMessage) {
  if (!up.ok || !up.body || !/^text\/event-stream(?:\s*;|$)/i.test(up.headers.get('content-type') || '')) {
    await up.body?.cancel().catch(() => {});
    throw new Error('Router tidak mengirim respons SSE.');
  }
  const decoder = new TextDecoder();
  let buffer = '', article = '';
  const consume = (event) => {
    const data = event.split(/\r?\n/).filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trimStart()).join('\n');
    if (data.trim() === '[DONE]') return true;
    if (/^event:[ \t]*error[ \t]*$/m.test(event)) throw new Error('Router mengirim error.');
    if (!data) return false;
    const msg = JSON.parse(data);
    if (msg.error) throw new Error('Router mengirim error.');
    const text = msg.choices?.[0]?.delta?.content;
    if (typeof text === 'string') article += text;
    onMessage?.(msg);
    return false;
  };
  let done = false;
  for await (const chunk of up.body) {
    buffer += decoder.decode(chunk, { stream: true });
    const events = buffer.split(/\r?\n\r?\n/);
    buffer = events.pop();
    if (events.some(consume)) { done = true; break; }
  }
  if (!done) consume(buffer + decoder.decode());
  article = article.replace(/<think>[\s\S]*?(?:<\/think>|$)/gi, '').trim();
  if (!article) throw new Error('Router tidak menghasilkan teks artikel.');
  return article;
}

const failures = new Map();
const digest = (value) => createHash('sha256').update(value).digest();
const passwordHash = digest(CFG.password);
const failureCleanup = setInterval(() => {
  for (const [ip, entry] of failures) if (entry.until <= Date.now()) failures.delete(ip);
}, 60_000);
failureCleanup.unref();

function authorize(ip, supplied, now = Date.now()) {
  if (!CFG.password) return 200;
  let entry = failures.get(ip);
  if (entry && entry.until <= now) { failures.delete(ip); entry = undefined; }
  if (entry?.count >= 10) return 429;
  if (timingSafeEqual(passwordHash, digest(typeof supplied === 'string' ? supplied : ''))) return 200;
  if (entry) entry.count++;
  else failures.set(ip, { count: 1, until: now + 60_000 });
  return 401;
}

function editorialText(value, max) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

async function editorial(res, body, fetchRouter = fetch) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return send(res, 400, { error: 'Input editorial tidak valid.' });
  }
  const { action } = body;
  const model = editorialText(body.model, 250) || CFG.model;
  const topic = editorialText(body.topic, 500);
  const paragraph = editorialText(body.paragraph, 8000);
  const article = editorialText(body.article, 24000);
  const instructions = {
    outline: 'Buat kerangka Markdown dengan 5 sampai 7 subjudul. Jangan menulis artikel atau mengarang fakta.',
    titles: 'Buat tepat tiga alternatif judul yang berbeda, masing-masing satu baris tanpa penomoran, maksimal 70 karakter. Jangan menambah klaim baru.',
    revise: 'Revisi hanya paragraf terpilih. Keluarkan satu paragraf prosa tanpa judul, daftar, pagar kode, atau penjelasan. Pertahankan fakta dan jangan tambahkan klaim baru.',
  };
  if (typeof action !== 'string' || !Object.hasOwn(instructions, action) || !model || (action === 'outline' && !topic) || (action === 'titles' && !article) || (action === 'revise' && !paragraph)) {
    return send(res, 400, { error: 'Lengkapi input editorial dan pilih model.' });
  }
  const ac = new AbortController();
  const timeout = setTimeout(() => ac.abort(), 45000);
  const abort = () => ac.abort();
  res.on('close', abort);
  try {
    const response = await fetchRouter(CFG.base + '/chat/completions', {
      method: 'POST', signal: ac.signal,
      headers: { 'Content-Type': 'application/json', ...(CFG.key ? { Authorization: 'Bearer ' + CFG.key } : {}) },
      body: JSON.stringify({ model, stream: false, messages: [
        { role: 'system', content: instructions[action] + ' Gunakan bahasa yang diminta. Jangan menyebut sumber, URL, atau referensi.' },
        { role: 'user', content: JSON.stringify({ topic, article: action === 'titles' ? article : undefined, paragraph: action === 'revise' ? paragraph : undefined, lang: body.lang === 'en' ? 'English' : 'Bahasa Indonesia', brandVoice: editorialText(body.brandVoice, 2000), notes: editorialText(body.notes, 2000) }) },
      ] }),
    });
    if (!response.ok) { await response.body?.cancel(); throw new Error(); }
    const raw = (await response.json())?.choices?.[0]?.message?.content;
    const text = sanitizeOutput(editorialText(raw, 16000)).trim();
    if (!text || text.length > 8000) throw new Error();
    if (action === 'revise' && (/\n\s*\n|^\s*(?:[#>*+-]\s|\d+[.)]\s|```|~~~|(?:META|EXCERPT):)/im.test(text))) throw new Error();
    if (action === 'titles') {
      const titles = [...new Set(text.split(/\r?\n/).map((line) => line.replace(/^\s*(?:#+\s*|[-*]\s+|\d+[.)]\s*)/, '').trim()).filter((line) => line && line.length <= 70))].slice(0, 3);
      if (titles.length < 2) throw new Error();
      return send(res, 200, { titles });
    }
    return send(res, 200, { text: action === 'revise' ? text.replace(/\s*\n\s*/g, ' ') : text });
  } catch {
    if (!res.destroyed) return send(res, 502, { error: 'Router gagal menghasilkan keluaran editorial yang valid.' });
  } finally {
    clearTimeout(timeout);
    res.removeListener('close', abort);
  }
}

async function route(req, res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'");
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;

  if (req.method === 'GET' && (p === '/' || p === '/index.html')) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(fs.readFileSync(path.join(__dirname, 'public', 'index.html')));
  }

  if (req.method === 'GET' && p === '/article-sanitizer.js') {
    res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' });
    return res.end([urlPattern, sanitizeOutput, splitArticle, formatArticle, countBodyWords, normalizeItalics].map((fn) => fn.toString()).join('\n') + '\n');
  }

  if (!p.startsWith('/api/')) return send(res, 404, { error: 'Not found' });

  if (p === '/api/config') {
    return send(res, 200, { model: CFG.model, needsPassword: !!CFG.password, searxng: !!CFG.searx });
  }

  const auth = authorize(req.socket.remoteAddress, req.headers['x-app-password']);
  if (auth === 401) return send(res, 401, { error: 'Password salah' });
  if (auth === 429) return send(res, 429, { error: 'Terlalu banyak percobaan password. Coba lagi nanti.' });

  if (p === '/api/skills' && req.method === 'GET') {
    res.setHeader('Cache-Control', 'no-store');
    const skills = await loadSkills();
    return send(res, 200, { skills: skills.map(({ id, name, description, italics, diagnostics }) => ({ id, name, description, italics, diagnostics })) });
  }

  if (p === '/api/models' && req.method === 'GET') {
    try {
      const r = await fetch(CFG.base + '/models', {
        headers: CFG.key ? { Authorization: 'Bearer ' + CFG.key } : {},
        signal: AbortSignal.timeout(10000),
      });
      const j = await r.json();
      return send(res, 200, { models: (j.data || []).map((m) => m.id).filter(Boolean).sort() });
    } catch (e) {
      return send(res, 200, { models: [], error: e.message });
    }
  }

  if (req.method !== 'POST') return send(res, 405, { error: 'Method not allowed' });
  const body = await readBody(req);

  if (p === '/api/search') {
    const q = String(body.q || '').trim();
    if (!q) return send(res, 400, { error: 'Kata kunci kosong' });
    return send(res, 200, await searchNews(q, body.lang === 'en' ? 'en' : 'id', clamp(+body.days || 14, 1, 60)));
  }

  if (p === '/api/extract') {
    const urls = (Array.isArray(body.urls) ? body.urls : []).slice(0, 8);
    return send(res, 200, { results: await Promise.all(urls.map((url) => extractOne(url))) });
  }

  if (p === '/api/generate') return generate(res, body);
  if (p === '/api/editorial') return editorial(res, body);

  return send(res, 404, { error: 'Not found' });
}

if (require.main === module) {
  http
    .createServer((req, res) => route(req, res).catch((e) => { if (!res.headersSent) send(res, 500, { error: e.message }); else res.end(); }))
    .listen(CFG.port, CFG.host, () => console.log(`Artikel AI jalan di http://${CFG.host}:${CFG.port}  →  ${CFG.base}`));
} else {
  module.exports = { parseBing, parseGoogle, extractText, buildMessages, sanitizeOutput, detectViolations, extractOne, generate, editorial, route, splitArticle, formatArticle, countBodyWords, parseSkill, loadSkills, selectSkills, normalizeItalics };
}
