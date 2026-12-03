// Adds a completed assessment to Wholesome Empire's OWN Kit account, then puts
// them in the results-email sequence. Never Warren's Kit: the env var is
// namespaced so the two can't be mixed up.
//
// Env (Vercel): WHOLESOME_KIT_API_KEY
//
// This endpoint is public and Kit emails whatever address it is given, so only
// values from the lists below can reach an email. Free text from the browser
// (other than a cleaned first name) never does.
const IDS = require('./_wholesome-kit-ids.json');

const KIT = 'https://api.kit.com/v4';

const TREATMENTS = ['scars', 'smp', 'brows', 'unsure'];
const STAGES = {
  'Ready for consult': 'ready',
  'Photo review recommended': 'photo-review',
  'Specialist review recommended': 'specialist-review',
  'Wait and prepare': 'wait',
  'Education first': 'learning',
};
// Every bestFitPath assess() can return (kept in step by wholesome-kit.test.js).
const PATHS = [
  'Scar & Stretch Mark Revision Review', 'Scar / Stretch Mark Camouflage Review', 'Specialist Photo Review Recommended',
  'Scalp Scar Camouflage Review', 'Full Scalp SMP Consultation', 'Hairline Definition Consultation',
  'Crown Density Review', 'SMP Density Consultation',
  'Previous Brow Work Review', 'Natural Brow Enhancement', 'Soft Powder Brow Match', 'Brow Shape Consultation', 'Brow Style Guidance',
  'Personalized Treatment Match',
];

const text = (v, n) => (typeof v === 'string' ? v.trim().slice(0, n) : '');
// Letters, spaces, hyphens, apostrophes and full stops: no links or markup.
const cleanName = (v) => text(v, 120).replace(/[^\p{L}\p{M} .'’-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 40);

// Pure: what we will store, or null if the payload isn't a real result.
function buildSubscriber(body, now = new Date()) {
  const lead = body && typeof body.lead === 'object' && body.lead ? body.lead : {};
  if (!TREATMENTS.includes(lead.branch) || !Object.hasOwn(STAGES, lead.stage) || !PATHS.includes(lead.path)) return null;
  const phone = text(body.phone, 40).replace(/[^\d+() .x-]/gi, '');
  return {
    email: text(body.email, 200).toLowerCase(),
    first_name: cleanName(body.first_name),
    fields: {
      assessment_treatment: lead.branch,
      assessment_path: lead.path,
      assessment_stage: lead.stage,
      assessment_date: now.toISOString().slice(0, 10),
      ...(phone ? { phone } : {}),
    },
    tags: [
      'assessment',
      `assessment-${lead.branch}`,
      `assessment-stage-${STAGES[lead.stage]}`,
      ...(body.email_updates === true ? ['assessment-email-updates'] : []),
    ],
  };
}

// Tags from an earlier attempt that this result replaces.
const isExclusive = (name) => name.startsWith('assessment-') && name !== 'assessment-email-updates';

async function enrollInKit(body, env = process.env, fetchImpl = fetch) {
  const key = env.WHOLESOME_KIT_API_KEY;
  if (!key || !IDS.sequence) return { enrolled: false, reason: 'not_configured' };
  const sub = buildSubscriber(body);
  if (!sub) return { enrolled: false, reason: 'invalid_result' };

  const signal = AbortSignal.timeout(9000);
  const kit = async (method, path, payload) => {
    const r = await fetchImpl(KIT + path, {
      method,
      headers: { 'X-Kit-Api-Key': key, 'Content-Type': 'application/json' },
      body: payload ? JSON.stringify(payload) : undefined,
      signal,
    });
    const t = await r.text();
    if (!r.ok) throw new Error(`Kit ${method} ${path} ${r.status}: ${t.slice(0, 300)}`);
    return t ? JSON.parse(t) : {};
  };

  const { subscriber } = await kit('POST', '/subscribers', {
    email_address: sub.email, first_name: sub.first_name || undefined, state: 'active', fields: sub.fields,
  });
  const current = (await kit('GET', `/subscribers/${subscriber.id}/tags?per_page=100`)).tags || [];
  const stale = current.filter((t) => isExclusive(t.name) && !sub.tags.includes(t.name));
  await Promise.all([
    ...stale.map((t) => kit('DELETE', `/tags/${t.id}/subscribers/${subscriber.id}`)),
    ...sub.tags.map((name) => kit('POST', `/tags/${IDS.tags[name]}/subscribers`, { email_address: sub.email })),
  ]);
  // Last, so the email renders with this attempt's fields.
  await kit('POST', `/sequences/${IDS.sequence}/subscribers`, { email_address: sub.email });
  return { enrolled: true };
}

module.exports = { buildSubscriber, enrollInKit, cleanName, TREATMENTS, STAGES, PATHS };
