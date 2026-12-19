'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseSkill, selectSkills, buildMessages, detectViolations, normalizeItalics, countBodyWords } = require('../server');

const skill = parseSkill('---\nname: Antislop\ndescription: Gaya\n---\nTulis konkret.\n## ban\n- ^klise\n- [\n## italic\n- backup\n- web hosting\n', 'antislop');

test('skill parser keeps prose and diagnoses malformed regex without dropping valid entries', () => {
  assert.equal(skill.name, 'Antislop');
  assert.equal(skill.prompt, 'Tulis konkret.');
  assert.equal(skill.bans[0].flags, 'im');
  assert.equal(skill.diagnostics[0].pattern, '[');
  assert.deepEqual(skill.italics, ['backup', 'web hosting']);
  assert.deepEqual(parseSkill('Hanya prosa', 'plain').bans, []);
});

test('skill selection ignores unknown and duplicate IDs and caps known choices', () => {
  const catalog = Array.from({ length: 6 }, (_, i) => ({ id: String(i) }));
  assert.deepEqual(selectSkills(['missing', '0', '0', '1', '2', '3', '4', '5'], catalog), catalog.slice(0, 5));
});

test('writing, continuation, and rewrite prompts include selected skills below angle with core priority', () => {
  for (const [mode, rewrite] of [[undefined, null], ['extend', null], ['extend', { article: 'Draf', violations: ['klise'] }]]) {
    const [system, user] = buildMessages({ topic: 'Cadangan', mode, article: 'Draf' }, rewrite, [skill]);
    assert.ok(system.content.indexOf('Kronologi maksimal') < system.content.indexOf('SKILL: Antislop'));
    assert.match(system.content, /selalu menang atas skill/);
    assert.match(user.content, /Terapkan skill terpilih \(Antislop\)/);
  }
});

test('skill violations merge with source checks and trigger above two em dashes only', () => {
  assert.deepEqual(detectViolations('Menurut Kompas\nKLISE — — —', ['kompas'], [skill]), ['kompas', 'Menurut Kompas', '"KLISE"', 'Tanda pisah panjang (—): 3, maksimal 2']);
  assert.deepEqual(detectViolations('Dua — —', [], [skill]), []);
});

test('italics preserve Markdown, brands and counts while splitting affixes', () => {
  const original = 'Backup web hosting di-backup, `backup`, **backup**, Cloud Backup.';
  const formatted = normalizeItalics(original, skill.italics);
  assert.equal(formatted, '*Backup* *web hosting* di-*backup*, `backup`, **backup**, Cloud Backup.');
  assert.equal(normalizeItalics(formatted, skill.italics), formatted);
  assert.equal(normalizeItalics('Ia bilang "backup" dan “backup”, lalu backup.', skill.italics),
    'Ia bilang "backup" dan “backup”, lalu *backup*.');
  assert.equal(countBodyWords(formatted), countBodyWords(original));
});

for (const scenario of ['clean', 'persistent', 'short']) {
  test(`selected skill in mock router: ${scenario}`, async () => {
    const { generate } = require('../server');
    const { EventEmitter } = require('node:events');
    const res = new EventEmitter();
    let output = '';
    res.writeHead = (status) => assert.equal(status, 200);
    res.write = (chunk) => { output += chunk; };
    res.end = () => {};
    const long = 'backup aman. '.repeat(100);
    const first = `Di era digital. ${long}`;
    const second = scenario === 'clean' ? long : scenario === 'short' ? 'backup aman.' : first;
    const requests = [];
    await generate(res, { topic: 'Cadangan', model: 'mock', words: 200, skills: ['antislop'], enforce: true, articleFormat: 'excerpt' }, async (_, options) => {
      requests.push(JSON.parse(options.body).messages);
      const content = requests.length === 1 ? first : second;
      return new Response(`data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\ndata: [DONE]\n\n`, { headers: { 'Content-Type': 'text/event-stream' } });
    });
    assert.equal(requests.length, 2);
    assert.match(requests[1][0].content, /SKILL: Antislop/);
    assert.match(requests[1][1].content, /Di era digital/i);
    const final = JSON.parse(output.match(/event: article\ndata: (.+)/)[1]);
    assert.match(final.article, /\*backup\*/);
    assert.equal(final.violations.length > 0, scenario !== 'clean');
    assert.equal(final.warning.includes('95%'), scenario === 'short');
  });
}
