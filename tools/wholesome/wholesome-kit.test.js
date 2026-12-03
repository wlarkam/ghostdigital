// Kit enrolment: what is stored, what is rejected, and call order. Never calls Kit.
//   node --test tools/wholesome/wholesome-kit.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { assess } from './assessment.js';
import { SCREENS } from './content.js';

const require = createRequire(import.meta.url);
const { buildSubscriber, enrollInKit, cleanName, PATHS, STAGES } = require('../../api/_wholesome-kit.js');
const IDS = require('../../api/_wholesome-kit-ids.json');

const body = (o = {}) => ({
  first_name: 'Maya', email: 'Maya@Example.com', phone: '403 555 0100',
  lead: { branch: 'scars', path: 'Scar & Stretch Mark Revision Review', stage: 'Photo review recommended', summary: 'private', answers: [['Holding you back', 'Self-conscious']] },
  ...o,
});

test('stores treatment, path, stage, date and phone, and nothing more private', () => {
  const s = buildSubscriber(body(), new Date('2026-12-04T00:00:00Z'));
  assert.equal(s.email, 'maya@example.com');
  assert.deepEqual(s.fields, { assessment_treatment: 'scars', assessment_path: 'Scar & Stretch Mark Revision Review', assessment_stage: 'Photo review recommended', assessment_date: '2026-12-04', phone: '403 555 0100' });
  assert.deepEqual(s.tags, ['assessment', 'assessment-scars', 'assessment-stage-photo-review']);
  assert.doesNotMatch(JSON.stringify(s), /Self-conscious|private/);
});

test('news and offers only with an explicit yes', () => {
  assert.ok(buildSubscriber(body({ email_updates: true })).tags.includes('assessment-email-updates'));
  for (const v of [undefined, false, 'true', 1]) assert.ok(!buildSubscriber(body({ email_updates: v })).tags.includes('assessment-email-updates'));
});

test('made-up results never reach an email', () => {
  for (const lead of [undefined, null, {}, { ...body().lead, path: 'Click http://evil.test' }, { ...body().lead, stage: 'toString' }, { ...body().lead, branch: 'x' }]) {
    assert.equal(buildSubscriber(body({ lead })), null);
  }
  assert.equal(cleanName('Win $$ http://evil.test/<b>{{x}}'), 'Win httpevil.testbx');
  assert.equal(cleanName("  Zoë O'Neil-Smith "), "Zoë O'Neil-Smith");
});

test('every result the assessment can give is accepted', () => {
  const opts = (id) => SCREENS[id].options.map((o) => o.id);
  const combos = (ids) => ids.reduce((acc, id) => acc.flatMap((a) => opts(id).map((v) => ({ ...a, [id]: v }))), [{}]);
  const sets = {
    scars: ['goal_scars', 'scar_heal', 'scar_state'], smp: ['goal_smp', 'timeline', 'smp_situation', 'smp_look', 'smp_prior'],
    brows: ['goal_brows', 'timeline', 'brow_fill', 'brow_prev', 'brow_style'], unsure: ['goal_unsure', 'timeline'],
  };
  const seen = new Set();
  for (const [concern, ids] of Object.entries(sets)) for (const a of combos(ids)) {
    const r = assess({ concern, ...a });
    seen.add(r.bestFitPath);
    assert.ok(PATHS.includes(r.bestFitPath), r.bestFitPath);
    assert.ok(STAGES[r.readinessStage], r.readinessStage);
  }
  assert.deepEqual([...seen].sort(), [...PATHS].sort());
});

test('clears old result tags, keeps others, and joins the sequence last', async () => {
  const tagNames = ['assessment', 'assessment-scars', 'assessment-stage-photo-review'];
  const saved = JSON.parse(JSON.stringify(IDS));
  IDS.sequence = 99; IDS.tags = Object.fromEntries(tagNames.map((n, i) => [n, i + 1]));
  const calls = [];
  const fake = async (url, o) => {
    calls.push(`${o.method} ${url.replace('https://api.kit.com/v4', '')}`);
    const j = url.includes('/subscribers/7/tags') ? { tags: [{ id: 50, name: 'assessment-smp' }, { id: 51, name: 'assessment-stage-ready' }, { id: 52, name: 'training-waitlist' }, { id: 53, name: 'assessment-email-updates' }] } : { subscriber: { id: 7 } };
    return { ok: true, status: 200, text: async () => JSON.stringify(j) };
  };
  try {
    assert.deepEqual(await enrollInKit(body(), { WHOLESOME_KIT_API_KEY: 'k' }, fake), { enrolled: true });
  } finally { Object.assign(IDS, saved); }
  assert.equal(calls[0], 'POST /subscribers');
  assert.equal(calls.at(-1), 'POST /sequences/99/subscribers');
  assert.deepEqual(calls.filter((c) => c.startsWith('DELETE')), ['DELETE /tags/50/subscribers/7', 'DELETE /tags/51/subscribers/7']);
});

test('without the clinic key it skips, even if a personal Kit key is set', async () => {
  const boom = () => { throw new Error('called Kit'); };
  assert.deepEqual(await enrollInKit(body(), { KIT_API_KEY: 'personal' }, boom), { enrolled: false, reason: 'not_configured' });
});

test('results email: balanced Liquid, every branch covered, house copy rules', () => {
  const h = readFileSync(new URL('./results-email.html', import.meta.url), 'utf8');
  assert.equal(h.match(/{% if /g).length, h.match(/{% endif %}/g).length);
  assert.equal(h.match(/{% else %}/g).length, h.match(/{% endif %}/g).length);
  for (const st of Object.keys(STAGES).filter((s) => s !== 'Education first')) assert.ok(h.includes(`== "${st}"`), st);
  assert.doesNotMatch(h, /—|\bactually\b|\bworth\b|\bquietly\b/i);
});
