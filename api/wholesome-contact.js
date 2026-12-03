// POST /api/wholesome-contact — records a contact opt-in linked to a submission,
// emails the lead to the clinic (and Warren) via Resend, and adds them to the
// clinic's own Kit account, which emails them their results.
//
// NOTE: KIT_API_KEY in this project is Warren's personal list. Clinic leads must
// never go there; _wholesome-kit.js uses WHOLESOME_KIT_API_KEY.
const { randomUUID } = require('node:crypto');
const { insert, readBody, isUuid } = require('./_supabase.js');
const { sendLeadEmail } = require('./_lead-email.js');
const { enrollInKit } = require('./_wholesome-kit.js');

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const clip = (v, n) => (typeof v === 'string' ? v.trim().slice(0, n) : null);

module.exports = async (req, res) => {
  res.setHeader('cache-control', 'no-store');
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'method_not_allowed' });
    return;
  }
  const body = readBody(req);
  const email = clip(body.email, 200);
  if (!email || !EMAIL_RE.test(email)) {
    res.status(400).json({ error: 'invalid_email' });
    return;
  }

  // Store, notify and enroll independently: one failing must not lose the lead.
  const [stored, mailed, kitted] = await Promise.allSettled([
    insert('wholesome_contacts', {
      id: randomUUID(),
      submission_id: isUuid(body.submission_id) ? body.submission_id : null,
      first_name: clip(body.first_name, 120),
      email,
      phone: clip(body.phone, 40),
      opt_in_sms: body.opt_in_sms === true,
      consent_to_outreach: true,
    }),
    sendLeadEmail(body),
    enrollInKit(body),
  ]);

  if (stored.status === 'rejected') console.error('contact store failed', stored.reason);
  const mail = mailed.status === 'fulfilled' ? mailed.value : { sent: false, reason: String(mailed.reason) };
  if (!mail.sent) console.error('lead email not sent', mail.reason, mail.detail || '');

  const kit = kitted.status === 'fulfilled' ? kitted.value : { enrolled: false, reason: String(kitted.reason) };
  if (!kit.enrolled) console.error('kit enroll failed', kit.reason);

  if (stored.status === 'rejected' && !mail.sent && !kit.enrolled) {
    res.status(502).json({ error: 'store_failed' });
    return;
  }
  res.status(200).json({ ok: true, notified: mail.sent, emailed: kit.enrolled });
};
