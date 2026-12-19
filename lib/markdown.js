'use strict';
// Konversi Markdown -> HTML yang aman di server: semua HTML mentah di-escape,
// hanya tautan http(s) tanpa kredensial yang menjadi anchor.

// Entitas dibangun dari potongan agar berkas sumber bebas urutan escape HTML.
const ENT_AMP = '&' + 'amp;';
const ENT_LT = '&' + 'lt;';
const ENT_GT = '&' + 'gt;';
const ENT_QUOT = '&' + 'quot;';
const ENT_APOS = '&#' + '39;';

function escapeHtml(value) {
  return String(value ?? '')
    .split('&').join(ENT_AMP)
    .split('<').join(ENT_LT)
    .split('>').join(ENT_GT)
    .split('"').join(ENT_QUOT)
    .split('\x27').join(ENT_APOS);
}

function decodeAmp(value) {
  return String(value || '').split(ENT_AMP).join('&');
}

function safeHref(raw) {
  const value = String(raw || '').trim();
  if (!/^https?:\/\//i.test(value)) return '';
  try {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return '';
    return url.href;
  } catch {
    return '';
  }
}

function renderInline(text) {
  let out = escapeHtml(text);
  // Kode inline dilindungi sebelum penekanan/tautan.
  const codeSpans = [];
  out = out.replace(/`([^`\n]+)`/g, (_, code) => {
    codeSpans.push(`<code>${code}</code>`);
    return `\u0000CODE${codeSpans.length - 1}\u0000`;
  });
  // Gambar: hanya URL http(s) aman, alt sudah di-escape.
  out = out.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (full, alt, href) => {
    const safe = safeHref(decodeAmp(href));
    return safe ? `<img src="${escapeHtml(safe)}" alt="${alt}" loading="lazy">` : alt;
  });
  // Tautan: URL dibatasi http(s) tanpa kredensial.
  out = out.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (full, label, href) => {
    const safe = safeHref(decodeAmp(href));
    return safe ? `<a href="${escapeHtml(safe)}" rel="noopener noreferrer">${label}</a>` : label;
  });
  out = out.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
    .replace(/__([^_\n]+)__/g, '<strong>$1</strong>')
    .replace(/(^|[^\w*])\*([^*\n]+)\*(?=[^\w*]|$)/g, '$1<em>$2</em>')
    .replace(/(^|[^\w_])_([^_\n]+)_(?=[^\w_]|$)/g, '$1<em>$2</em>')
    .replace(/~~([^~\n]+)~~/g, '<del>$1</del>');
  out = out.replace(/\u0000CODE(\d+)\u0000/g, (_, index) => codeSpans[Number(index)]);
  return out;
}

function markdownToHtml(markdown) {
  const text = String(markdown ?? '').replace(/\r\n?/g, '\n');
  const lines = text.split('\n');
  const html = [];
  let paragraph = [];
  let listType = '';
  let listItems = [];
  let quote = [];
  let inCode = false;
  let codeLines = [];
  let codeLang = '';
  let codeFenceChar = '';

  const flushParagraph = () => {
    if (!paragraph.length) return;
    html.push(`<p>${renderInline(paragraph.join('\n')).replace(/\n/g, '<br>')}</p>`);
    paragraph = [];
  };
  const flushList = () => {
    if (!listItems.length) { listType = ''; return; }
    const tag = listType === 'ol' ? 'ol' : 'ul';
    html.push(`<${tag}>${listItems.map((item) => `<li>${renderInline(item)}</li>`).join('')}</${tag}>`);
    listItems = [];
    listType = '';
  };
  const flushQuote = () => {
    if (!quote.length) return;
    html.push(`<blockquote><p>${renderInline(quote.join('\n')).replace(/\n/g, '<br>')}</p></blockquote>`);
    quote = [];
  };
  const flushAll = () => { flushParagraph(); flushList(); flushQuote(); };

  for (const line of lines) {
    const fence = /^ {0,3}(`{3,}|~{3,})[ \t]*([\w+-]*)[ \t]*$/.exec(line);
    if (fence) {
      if (!inCode) {
        flushAll();
        inCode = true;
        codeLang = fence[2] || '';
        codeFenceChar = fence[1][0];
        codeLines = [];
      } else if (fence[1][0] === codeFenceChar) {
        html.push(`<pre><code${codeLang ? ` class="language-${escapeHtml(codeLang)}"` : ''}>${escapeHtml(codeLines.join('\n'))}</code></pre>`);
        inCode = false;
        codeLines = [];
        codeLang = '';
        codeFenceChar = '';
      } else {
        codeLines.push(line);
      }
      continue;
    }
    if (inCode) {
      codeLines.push(line);
      continue;
    }
    const heading = /^ {0,3}(#{1,6})[ \t]+(.+?)[ \t]*#*[ \t]*$/.exec(line);
    if (heading) {
      flushAll();
      const level = heading[1].length;
      html.push(`<h${level}>${renderInline(heading[2].trim())}</h${level}>`);
      continue;
    }
    if (/^ {0,3}(?:[-*_][ \t]*){3,}$/.test(line)) {
      flushAll();
      html.push('<hr>');
      continue;
    }
    const quoteLine = /^ {0,3}>[ \t]?(.*)$/.exec(line);
    if (quoteLine) {
      flushParagraph();
      flushList();
      quote.push(quoteLine[1]);
      continue;
    }
    const bullet = /^[ \t]*[-*+][ \t]+(.+)$/.exec(line);
    const numbered = /^[ \t]*\d+[.)][ \t]+(.+)$/.exec(line);
    if (bullet || numbered) {
      flushParagraph();
      flushQuote();
      const type = bullet ? 'ul' : 'ol';
      if (listType && listType !== type) flushList();
      listType = type;
      listItems.push((bullet || numbered)[1]);
      continue;
    }
    if (!line.trim()) {
      flushAll();
      continue;
    }
    flushList();
    flushQuote();
    paragraph.push(line.trim());
  }
  if (inCode) {
    html.push(`<pre><code>${escapeHtml(codeLines.join('\n'))}</code></pre>`);
  }
  flushAll();
  return html.join('\n');
}

function slugify(value) {
  return String(value || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-')
    .slice(0, 90) || 'artikel';
}

module.exports = { markdownToHtml, escapeHtml, slugify, safeHref, renderInline };
