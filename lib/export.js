'use strict';
// Ekspor artikel ke Markdown, HTML, dan JSON dengan metadata SEO dipertahankan.
const { markdownToHtml, escapeHtml, slugify, safeHref } = require('./markdown');

function serverHelpers() {
  // Lazy require untuk menghindari siklus dengan server.js.
  return require('../server');
}

function normalizeArticle(raw = {}) {
  const helpers = serverHelpers();
  const markdown = typeof raw.markdown === 'string' && raw.markdown.trim()
    ? raw.markdown
    : helpers.formatArticle({
      title: typeof raw.title === 'string' ? raw.title : '',
      body: typeof raw.body === 'string' ? raw.body : (typeof raw.content === 'string' ? raw.content : ''),
      excerpt: typeof raw.excerpt === 'string' ? raw.excerpt : '',
    });
  const parsed = helpers.splitArticle(markdown);
  const title = typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim() : parsed.title;
  const excerpt = typeof raw.excerpt === 'string' && raw.excerpt.trim() ? raw.excerpt.trim() : parsed.excerpt;
  const fullMarkdown = helpers.formatArticle({ title, body: parsed.body, excerpt });
  const wordCount = helpers.countBodyWords(parsed.body);
  const slug = slugify(raw.slug || title || raw.focusKeyword || 'artikel');
  const focusKeyword = typeof raw.focusKeyword === 'string' ? raw.focusKeyword.trim().slice(0, 120) : '';
  const wordpress = raw.wordpress && typeof raw.wordpress === 'object'
    ? {
      postId: Number.isInteger(Number(raw.wordpress.postId)) ? Number(raw.wordpress.postId) : null,
      url: safeHref(raw.wordpress.url) || '',
    }
    : null;
  return {
    id: typeof raw.id === 'string' ? raw.id : '',
    title,
    excerpt,
    slug,
    markdown: fullMarkdown,
    html: markdownToHtml(parsed.body),
    wordCount,
    focusKeyword,
    siteId: typeof raw.siteId === 'string' ? raw.siteId : '',
    lang: raw.lang === 'en' ? 'en' : 'id',
    wordpress,
    seo: {
      focusKeyword,
      metaDescription: excerpt,
    },
  };
}

function frontMatter(article) {
  const lines = ['---'];
  const add = (key, value) => {
    if (value === undefined || value === null || value === '') return;
    lines.push(`${key}: ${JSON.stringify(String(value))}`);
  };
  add('title', article.title);
  add('slug', article.slug);
  add('excerpt', article.excerpt);
  add('focusKeyword', article.focusKeyword);
  add('wordCount', article.wordCount);
  if (article.wordpress?.url) add('sourceUrl', article.wordpress.url);
  lines.push('---');
  return lines.join('\n');
}

function htmlDocument(article) {
  const lang = article.lang === 'en' ? 'en' : 'id';
  const canonical = article.wordpress?.url && safeHref(article.wordpress.url) ? article.wordpress.url : '';
  const meta = [
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${escapeHtml(article.title || article.slug)}</title>`,
    article.excerpt ? `<meta name="description" content="${escapeHtml(article.excerpt)}">` : '',
    article.focusKeyword ? `<meta name="keywords" content="${escapeHtml(article.focusKeyword)}">` : '',
    canonical ? `<link rel="canonical" href="${escapeHtml(canonical)}">` : '',
  ].filter(Boolean).join('\n  ');
  return `<!doctype html>
<html lang="${lang}">
<head>
  ${meta}
</head>
<body>
<article>
<h1>${escapeHtml(article.title)}</h1>
${article.excerpt ? `<p><em>${escapeHtml(article.excerpt)}</em></p>` : ''}
${article.html}
</article>
</body>
</html>
`;
}

function exportArticle(input, format = 'md') {
  if (!['md', 'html', 'json'].includes(format)) {
    return { error: 'Format ekspor tidak dikenal (gunakan md, html, atau json).', status: 400 };
  }
  const article = normalizeArticle(input);
  if (format === 'md') {
    return {
      content: article.markdown + '\n',
      contentType: 'text/markdown; charset=utf-8',
      extension: 'md',
      filename: `${article.slug}.md`,
      article,
      status: 200,
    };
  }
  if (format === 'html') {
    return {
      content: htmlDocument(article),
      contentType: 'text/html; charset=utf-8',
      extension: 'html',
      filename: `${article.slug}.html`,
      article,
      status: 200,
    };
  }
  const payload = {
    version: 1,
    exportedAt: new Date().toISOString(),
    articles: [{
      id: article.id,
      title: article.title,
      excerpt: article.excerpt,
      slug: article.slug,
      markdown: article.markdown,
      html: article.html,
      wordCount: article.wordCount,
      seo: article.seo,
      wordpress: article.wordpress,
    }],
  };
  return {
    content: JSON.stringify(payload, null, 2) + '\n',
    contentType: 'application/json; charset=utf-8',
    extension: 'json',
    filename: `${article.slug}.json`,
    article,
    status: 200,
  };
}

function exportBatch(inputs, format = 'md', options = {}) {
  if (!['md', 'html', 'json'].includes(format)) {
    return { error: 'Format ekspor tidak dikenal (gunakan md, html, atau json).', status: 400 };
  }
  const list = Array.isArray(inputs) ? inputs : [];
  if (!list.length) return { error: 'Tidak ada artikel untuk diekspor.', status: 400 };
  if (list.length > 100) return { error: 'Maksimum 100 artikel per ekspor.', status: 400 };
  const articles = list.map(normalizeArticle);
  const baseName = slugify(options.filename || 'ekspor-artikel').replace(/\.(md|html|json)$/i, '');
  if (format === 'md') {
    const content = articles.map((article) => frontMatter(article) + '\n\n' + article.markdown).join('\n\n---\n\n') + '\n';
    return { content, contentType: 'text/markdown; charset=utf-8', extension: 'md', filename: `${baseName}.md`, articles, status: 200 };
  }
  if (format === 'html') {
    const content = `<!doctype html>
<html lang="id">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(baseName)}</title>
</head>
<body>
${articles.map((article) => `<article>
<h1>${escapeHtml(article.title)}</h1>
${article.excerpt ? `<p><em>${escapeHtml(article.excerpt)}</em></p>` : ''}
${article.html}
</article>`).join('\n<hr>\n')}
</body>
</html>
`;
    return { content, contentType: 'text/html; charset=utf-8', extension: 'html', filename: `${baseName}.html`, articles, status: 200 };
  }
  const payload = {
    version: 1,
    exportedAt: new Date().toISOString(),
    articles: articles.map((article) => ({
      id: article.id,
      title: article.title,
      excerpt: article.excerpt,
      slug: article.slug,
      markdown: article.markdown,
      html: article.html,
      wordCount: article.wordCount,
      seo: article.seo,
      wordpress: article.wordpress,
    })),
  };
  return { content: JSON.stringify(payload, null, 2) + '\n', contentType: 'application/json; charset=utf-8', extension: 'json', filename: `${baseName}.json`, articles, status: 200 };
}

module.exports = { normalizeArticle, exportArticle, exportBatch, htmlDocument, frontMatter };
