// Kit setup for the assessment, run against Wholesome Empire's Kit account.
//   WHOLESOME_KIT_API_KEY=... node tools/wholesome/kit-setup.mjs            create/reuse everything, email stays a draft
//   WHOLESOME_KIT_API_KEY=... node tools/wholesome/kit-setup.mjs --publish  push results-email.html and turn it on
// Safe to re-run: existing items are reused by name. Writes api/_wholesome-kit-ids.json.
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const { TREATMENTS, STAGES } = createRequire(import.meta.url)('../../api/_wholesome-kit.js');
const KEY = process.env.WHOLESOME_KIT_API_KEY;
if (!KEY) { console.error('Set WHOLESOME_KIT_API_KEY'); process.exit(1); }
const PUBLISH = process.argv.includes('--publish');

const SEQUENCE = 'Assessment — Your Results';
const SUBJECT = 'Your results are ready, {{ subscriber.first_name | default: "friend" }}';
const PREVIEW = 'Your best fit, where you are right now, and your next step.';
const TEMPLATE = 'Branded Sage - NEW';
const FROM = 'coordinator@wholesomeempireyyc.com';
const FIELDS = { assessment_treatment: 'Assessment Treatment', assessment_path: 'Assessment Path', assessment_stage: 'Assessment Stage', assessment_date: 'Assessment Date' };
const TAGS = ['assessment', ...TREATMENTS.map((t) => `assessment-${t}`), ...Object.values(STAGES).map((s) => `assessment-stage-${s}`), 'assessment-email-updates'];

async function api(method, path, body) {
  const r = await fetch('https://api.kit.com/v4' + path, {
    method, headers: { 'X-Kit-Api-Key': KEY, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined,
  });
  const t = await r.text();
  if (!r.ok) throw new Error(`${method} ${path} ${r.status}: ${t.slice(0, 400)}`);
  return t ? JSON.parse(t) : {};
}
async function all(path, key) {
  const out = [];
  for (let after = ''; ;) {
    const j = await api('GET', `${path}?per_page=100${after ? `&after=${after}` : ''}`);
    out.push(...(j[key] || []));
    if (!j.pagination?.has_next_page) return out;
    after = j.pagination.end_cursor;
  }
}

const { account } = await api('GET', '/account');
if (account.primary_email_address !== 'wholesomeempireyyc@gmail.com') throw new Error(`Wrong Kit account: ${account.name}`);

const fields = await all('/custom_fields', 'custom_fields');
for (const [key, label] of Object.entries(FIELDS)) {
  if (fields.some((f) => f.key === key)) continue;
  const got = (await api('POST', '/custom_fields', { label })).custom_field.key;
  if (got !== key) throw new Error(`Expected field ${key}, Kit made ${got}`);
  console.log('field created', key);
}

const have = await all('/tags', 'tags');
const tags = {};
for (const name of TAGS) {
  const t = have.find((x) => x.name === name) || (await api('POST', '/tags', { name })).tag;
  tags[name] = t.id;
}
console.log('tags ready', Object.keys(tags).length);

const template = (await all('/email_templates', 'email_templates')).find((t) => t.name === TEMPLATE);
if (!template) throw new Error(`Template "${TEMPLATE}" not found`);
const seq = (await all('/sequences', 'sequences')).find((s) => s.name === SEQUENCE)
  || (await api('POST', '/sequences', { name: SEQUENCE, repeat: true, email_address: FROM, email_template_id: template.id })).sequence;
if (!seq.repeat) throw new Error('Sequence has repeat off: retakers would get nothing');

const payload = {
  subject: SUBJECT, preview_text: PREVIEW, content: readFileSync(new URL('./results-email.html', import.meta.url), 'utf8').trim(),
  delay_value: 0, delay_unit: 'days', email_template_id: template.id, email_address: FROM,
};
const list = (await api('GET', `/sequences/${seq.id}/emails`)).emails || [];
const id = list[0]?.id ?? (await api('POST', `/sequences/${seq.id}/emails`, payload)).email.id;
await api('PUT', `/sequences/${seq.id}/emails/${id}`, { ...payload, published: PUBLISH || Boolean(list[0]?.published) });
const { email } = await api('GET', `/sequences/${seq.id}/emails/${id}`);
console.log('sequence', seq.id, '| email', id, '| published:', email.published, '| template:', email.email_template_id, '| from:', email.email_address);

writeFileSync(new URL('../../api/_wholesome-kit-ids.json', import.meta.url), JSON.stringify({ sequence: seq.id, tags }, null, 2) + '\n');
