'use strict';
// Workflow automation: keyword -> research -> outline -> generate -> seo -> review -> publish.
// Memakai ulang fungsi Phase 1-3 lewat deps; approval manusia default sebelum publish.
const { safeError } = require('./redact');
const { normalizeArticle } = require('./export');
const { deriveProvider } = require('./tokens');

const STAGE_DEFS = ['research', 'outline', 'generate', 'seo', 'review', 'publish'];

function workflowAutoApprove() {
  return String(process.env.WORKFLOW_AUTO_APPROVE || '').toLowerCase() === 'true';
}

function stageState(job, name) {
  return (job.stages || []).find((stage) => stage.name === name) || null;
}

async function promptForStage(job, name, ctx, deps, artifact) {
  const brief = job.brief || {};
  const topic = job.topic || job.keyword;
  const base = {
    model: brief.model,
    topic,
    lang: brief.lang,
    tone: brief.tone,
    angle: brief.angle,
    words: brief.words,
    notes: brief.notes,
    brandVoice: brief.brandVoice,
    outline: brief.outline,
    skills: brief.skills,
    articleFormat: brief.articleFormat,
    focusKeyword: job.focusKeyword || job.keyword,
  };
  if (name === 'outline') {
    if (typeof deps.requestEditorialCore !== 'function') throw new Error('requestEditorialCore tidak tersedia.');
    const result = await deps.requestEditorialCore({ ...base, action: 'outline' }, { fetch: deps.fetch, signal: ctx.signal });
    const outline = typeof result?.text === 'string' && result.text.trim() ? result.text.trim() : '';
    if (!outline) throw new Error('Tahap outline tidak menghasilkan kerangka.');
    await ctx.setStage('outline', {
      status: 'completed', finishedAt: new Date().toISOString(), summary: { outline, length: outline.length },
    });
    return { outline };
  }
  if (name === 'generate') {
    if (typeof deps.generateArticleCore !== 'function') throw new Error('generateArticleCore tidak tersedia.');
    const outline = artifact.outline || brief.outline || '';
    const sources = Array.isArray(artifact.sources) ? artifact.sources : [];
    const result = await deps.generateArticleCore({
      ...base,
      outline,
      sources,
      sourcesMeta: artifact.sourcesMeta || [],
      enforce: brief.enforce !== false,
    }, { fetch: deps.fetch, signal: ctx.signal });
    const article = typeof result?.article === 'string' ? result.article : '';
    if (!article.trim()) throw new Error('Tahap generate tidak menghasilkan artikel.');
    let usageId = '';
    if (deps.tokens && typeof deps.tokens.recordUsage === 'function') {
      try {
        const entry = await deps.tokens.recordUsage({
          model: brief.model || '',
          provider: deps.tokensProvider ? deps.tokensProvider(brief.model) : deriveProvider(brief.model),
          action: 'automation',
          jobId: job.id,
          batchId: job.batchId,
          siteId: job.siteId,
          usage: result.usage || { inputTokens: null, outputTokens: null, totalTokens: null, usageAvailable: false },
        });
        usageId = entry?.id || '';
      } catch {}
    }
    await ctx.setStage('generate', {
      status: 'completed', finishedAt: new Date().toISOString(),
      summary: { length: article.length, warning: result.warning || '', violations: result.violations || [], usageId },
    });
    return { article, usage: result.usage || null, usageId };
  }
  return null;
}

async function runWorkflow(job, ctx, deps = {}) {
  const signal = ctx.signal;
  const artifact = (await ctx.artifact()) || {};
  const startAt = Date.now();
  const stage = async (name, fn) => {
    if (signal?.aborted) throw Object.assign(new Error('Dibatalkan.'), { code: 'aborted' });
    const existing = stageState(job, name);
    if (existing?.status === 'completed') return;
    await ctx.setStage(name, { status: 'running', startedAt: new Date().toISOString(), error: '' });
    try {
      const result = await fn();
      if (result && typeof result === 'object' && result.patch) {
        await ctx.saveArtifact({ ...(await ctx.artifact() || {}), ...result.patch });
      }
      await ctx.setStage(name, { status: 'completed', finishedAt: new Date().toISOString() });
      return result;
    } catch (error) {
      await ctx.setStage(name, { status: 'failed', finishedAt: new Date().toISOString(), error: safeError(error) });
      throw error;
    }
  };

  // 1. research
  await stage('research', async () => {
    const brief = job.brief || {};
    const lang = brief.lang === 'en' ? 'en' : 'id';
    const days = brief.days || 14;
    const search = deps.searchNews;
    if (typeof search !== 'function') throw new Error('searchNews tidak tersedia.');
    const searchResult = await search(job.keyword, lang, days);
    const raw = Array.isArray(searchResult?.results) ? searchResult.results.slice(0, 8) : [];
    const extract = deps.extractOne;
    const sources = [];
    for (const item of raw) {
      if (signal?.aborted) throw Object.assign(new Error('Dibatalkan.'), { code: 'aborted' });
      let text = '';
      if (typeof extract === 'function' && item?.url) {
        try {
          const res = await extract(item.url);
          text = typeof res?.text === 'string' ? res.text.slice(0, 4000) : '';
        } catch {}
      }
      sources.push({
        title: item.title || '',
        url: item.url || '',
        source: item.source || '',
        date: item.date || '',
        snippet: item.snippet || '',
        text,
      });
    }
    let serp = null;
    if (typeof deps.analyzeSerpData === 'function') serp = deps.analyzeSerpData(job.keyword, lang, days, searchResult);
    const sourcesMeta = typeof deps.manageSources === 'function'
      ? await deps.manageSources({ sources: (brief.sources?.length ? brief.sources : sources).slice(0, 8) }, { extractOne: extract })
      : null;
    const summary = {
      provider: searchResult?.provider || null,
      resultCount: raw.length,
      selectedCount: sources.length,
      serpSummary: serp ? { count: serp.count, domains: serp.domains, queryCoverage: serp.queryCoverage } : null,
    };
    await ctx.setStage('research', { summary });
    await ctx.saveArtifact({
      ...(await ctx.artifact() || {}),
      keyword: job.keyword,
      sources,
      sourcesMeta,
      serp,
    });
    await ctx.progress(15, 'Riset selesai.');
    return { patch: { sources, sourcesMeta, serp } };
  });

  // 2. outline
  const existingOutline = stageState(job, 'outline');
  let outline = artifact.outline || existingOutline?.summary?.outline || '';
  if (!outline) {
    const outlineResult = await stage('outline', () => promptForStage(job, 'outline', ctx, deps, artifact));
    outline = outlineResult?.outline || '';
  }
  if (outline && !artifact.outline) await ctx.saveArtifact({ ...(await ctx.artifact() || {}), outline });
  await ctx.progress(35, 'Kerangka selesai.');

  // 3. generate
  const genExisting = stageState(job, 'generate');
  if (!(genExisting?.status === 'completed' && artifact.article)) {
    const result = await stage('generate', () => promptForStage(job, 'generate', ctx, deps, { ...artifact, outline }));
    if (result?.article) {
      await ctx.saveArtifact({ ...(await ctx.artifact() || {}), article: result.article, usage: result.usage || null });
    }
  }
  const currentArtifact = await ctx.artifact();
  const article = currentArtifact?.article || '';
  if (!article) throw new Error('Artikel workflow kosong.');
  await ctx.progress(60, 'Artikel selesai.');

  // 4. seo
  await stage('seo', async () => {
    const brief = job.brief || {};
    const seo = typeof deps.analyzeSeo === 'function' ? deps.analyzeSeo({
      article,
      focusKeyword: job.focusKeyword || job.keyword,
      topic: job.topic || job.keyword,
      targetWords: brief.words,
      lang: brief.lang,
      brandVoice: brief.brandVoice,
      outline,
    }) : null;
    const keywords = typeof deps.analyzeKeywords === 'function' ? deps.analyzeKeywords({
      topic: job.topic || job.keyword,
      query: job.keyword,
      notes: brief.notes,
      brandVoice: brief.brandVoice,
      outline,
      article,
      serpResults: (currentArtifact?.serp?.results || []).slice(0, 15),
      sources: currentArtifact?.sources || [],
    }) : null;
    const facts = typeof deps.analyzeFacts === 'function' ? await deps.analyzeFacts({
      article,
      sources: currentArtifact?.sources || [],
    }, { extractOne: deps.extractOne }) : null;
    const links = typeof deps.analyzeLinks === 'function' && brief.linkCandidates
      ? deps.analyzeLinks({ article, site: brief.seoDomain || brief.site, candidates: brief.linkCandidates })
      : null;
    const summary = {
      seoSummary: seo?.summary || null,
      factSummary: facts?.summary || null,
      keywordGaps: keywords?.gaps?.slice(0, 5) || [],
      linkSuggestions: links?.suggestions?.length || 0,
    };
    await ctx.setStage('seo', { summary });
    await ctx.saveArtifact({ ...(await ctx.artifact() || {}), seo, facts, links, keywords });
    await ctx.progress(80, 'Analisis SEO selesai.');
  });

  // 5. review: gerbang approval default.
  const reviewStage = stageState(job, 'review');
  if (reviewStage?.status !== 'completed') {
    const seoArtifact = await ctx.artifact();
    const autoApprove = workflowAutoApprove();
    await ctx.setStage('review', {
      status: 'completed',
      finishedAt: new Date().toISOString(),
      summary: {
        awaitingApproval: !autoApprove,
        seo: seoArtifact?.seo?.summary || null,
        facts: seoArtifact?.facts?.summary || null,
        autoApproved: autoApprove,
      },
    });
  }
  await ctx.progress(90, workflowAutoApprove() ? 'Review selesai (auto-approve).' : 'Menunggu persetujuan.');

  // 6. publish: TIDAK dipanggil di sini. Hanya lewat approve/scheduler.
  return {
    awaitingApproval: true,
    article: normalizeArticle({
      id: job.id,
      markdown: article,
      focusKeyword: job.focusKeyword,
      slug: job.focusKeyword || job.keyword,
      siteId: job.siteId,
      lang: job.brief?.lang,
      wordpress: job.wordpress,
    }),
    usageId: '',
    percent: 90,
    message: 'Menunggu persetujuan manusia sebelum publish.',
    elapsedMs: Date.now() - startAt,
  };
}

module.exports = { runWorkflow, STAGE_DEFS, workflowAutoApprove };
