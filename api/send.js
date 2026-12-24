/* Vercel version of send.php: emails the website forms to RideView through Gmail.
   Needs two environment variables in the Vercel project:
     SMTP_USER  the Google mailbox that sends the mail, e.g. info@rideview.in
     SMTP_PASS  a Google "app password" for that mailbox (never put it in this file)
   Keep the fields and checks in step with send.php. */
const nodemailer = require('nodemailer');

const MAIL_TO = 'info@rideview.in';
const FIELDS = ['Request', 'Name', 'Company', 'email', 'Phone', 'Enquiry type', 'Format', 'Industry', 'Campaign objective', 'Campaign requirements'];
const MAX_PER_IP = 8;
const WINDOW_MS = 600000;
const hits = new Map(); // per running instance, so a brake on bursts rather than a hard limit

const clean = (v, long) => {
  const s = long ? v.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]+/g, ' ') : v.replace(/[\x00-\x1F\x7F]+/g, ' ');
  return Array.from(s.trim()).slice(0, long ? 5000 : 200).join('');
};

function tooMany(ip) {
  const now = Date.now();
  if (hits.size > 5000) hits.clear();
  const t = (hits.get(ip) || []).filter((x) => x > now - WINDOW_MS);
  if (t.length >= MAX_PER_IP) return true;
  hits.set(ip, t.concat(now));
  return false;
}

module.exports = async (req, res) => {
  const reply = (status, success, message) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return res.status(status).json({ success, message });
  };

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return reply(405, false, 'Only form submissions are accepted.');
  }

  // Accept submissions from this website only.
  if (req.headers.origin) {
    let from = '';
    try { from = new URL(req.headers.origin).host; } catch (e) { /* stays empty */ }
    if (!from || from !== req.headers.host) return reply(403, false, 'Not allowed.');
  }

  let body;
  try { body = req.body; } catch (e) { body = null; } // Vercel throws here on broken JSON
  if (!body || typeof body !== 'object' || Array.isArray(body)) return reply(400, false, 'The form could not be read.');
  if (JSON.stringify(body).length > 30000) return reply(413, false, 'The message is too long.');

  // Hidden field that people never see: only bots fill it in. Pretend it worked.
  if (body._honey) return reply(200, true, 'Sent.');

  const data = {};
  for (const f of FIELDS) {
    if (typeof body[f] !== 'string') continue;
    const v = clean(body[f], f.startsWith('Campaign'));
    if (v) data[f] = v;
  }

  const email = data.email || '';
  if (email && !/^[^\s@<>(),;:"\\[\]]+@[^\s@<>(),;:"\\[\]]+\.[^\s@<>(),;:"\\[\]]+$/.test(email)) return reply(422, false, 'The email address is not valid.');
  if (!email && !data.Phone) return reply(422, false, 'An email address or phone number is needed.');
  const kit = Boolean(data.Request);
  if (!kit && (!data.Name || !data.Company)) return reply(422, false, 'Name and company are needed.');

  if (tooMany(String(req.headers['x-real-ip'] || ''))) return reply(429, false, 'Too many submissions. Please try again later.');

  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;
  if (!user || !pass) {
    console.error('RideView form: SMTP_USER and SMTP_PASS are not set in Vercel.');
    return reply(500, false, 'The email could not be sent.');
  }

  const subject = kit ? 'Media kit request from ' + email : (data['Enquiry type'] || 'Media proposal request') + ' from ' + data.Company;
  const text = Object.entries(data)
    .map(([f, v]) => (f === 'email' ? 'Email' : f) + ':' + (v.includes('\n') ? '\n' : ' ') + v)
    .join('\n\n') + '\n\n--\nSent from the RideView website.';

  try {
    await nodemailer.createTransport({
      host: 'smtp.gmail.com', port: 465, secure: true,
      auth: { user, pass: pass.replace(/\s+/g, '') },
      connectionTimeout: 8000, greetingTimeout: 8000, socketTimeout: 12000,
    }).sendMail({
      from: { name: 'RideView website', address: user },
      to: MAIL_TO,
      replyTo: email || undefined,
      subject: Array.from(subject).slice(0, 120).join(''),
      text,
    });
  } catch (e) {
    console.error('RideView form: ' + (e.code || e.name) + ' ' + (e.responseCode || ''));
    return reply(502, false, 'The email could not be sent.');
  }
  return reply(200, true, 'Sent.');
};
