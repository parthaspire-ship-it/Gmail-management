// const nodemailer = require("nodemailer");
// const { getAccessToken } = require("../imap/googleAuth");

// async function sendViaGmail(mailbox, msg) {
//   const accessToken = await getAccessToken(mailbox._id.toString());

//   const transporter = nodemailer.createTransport({
//     host: "smtp.gmail.com",
//     port: 465,
//     secure: true,
//     auth: { type: "OAuth2", user: mailbox.email, accessToken }
//   });

//   const info = await transporter.sendMail(msg);
//   return { messageId: info.messageId, response: info.response };
// }

// module.exports = { sendViaGmail };



// lib/sendMail.js
const nodemailer = require('nodemailer');
const { getAccessToken } = require('../imap/googleAuth'); // returns plaintext access token
const { getMicrosoftAccessToken } = require('../imap/microsoftAuth'); // returns plaintext access token
const { decrypt, hasKey } = require('../lib/crypto');

function normalizeProviderName(name) {
  if (!name) return '';
  return String(name).toLowerCase().trim();
}

function detectProvider(mailbox) {
  if (mailbox && mailbox.provider) {
    const p = normalizeProviderName(mailbox.provider);
    if (['gmail', 'google'].includes(p)) return 'gmail';
    if (['microsoft', 'outlook', 'office365', 'o365', 'hotmail', 'live', 'msn'].includes(p)) return 'microsoft';
    if (['hostinger', 'hostinagar', 'hostingar', 'gostinagar'].includes(p)) return 'hostinagar';
    if (['cpanel', 'generic', 'self-hosted'].includes(p)) return 'generic';
    return p;
  }

  const email = (mailbox && mailbox.email || '').toLowerCase();
  if (email.endsWith('@gmail.com') || email.endsWith('@googlemail.com')) return 'gmail';
  if (
    email.endsWith('@outlook.com') ||
    email.endsWith('@hotmail.com') ||
    email.endsWith('@live.com') ||
    email.endsWith('@msn.com')
  ) return 'microsoft';
  // hostinger hint
  if (email.includes('hostinger') || email.includes('hostinagar') || email.includes('hostingar')) return 'hostinagar';
  return 'generic';
}

/**
 * Build SMTP transport options for a mailbox.
 * Supports OAuth2 (Gmail, Microsoft) and password-based (hosted) auth.
 */
async function buildTransportOptions(mailbox) {
  if (!mailbox) throw new Error('mailbox required');
  if (!mailbox.email) throw new Error('mailbox.email required');

  const provider = detectProvider(mailbox);

  // Allow per-mailbox overrides
  let host = mailbox.smtpHost;
  let port = mailbox.smtpPort ? Number(mailbox.smtpPort) : undefined;
  let secure = mailbox.smtpSecure === undefined ? undefined : Boolean(mailbox.smtpSecure);
  let smtpAuth = mailbox.smtpAuth; // 'oauth2' | 'password'

  // Fill sensible defaults if not provided
  if (!host) {
    if (provider === 'gmail') host = process.env.GMAIL_SMTP_HOST || 'smtp.gmail.com';
    else if (provider === 'microsoft') host = process.env.MICROSOFT_SMTP_HOST || 'smtp.office365.com';
    else if (provider === 'hostinagar') host = process.env.HOSTINGAR_SMTP_HOST || process.env.HOSTINGER_SMTP_HOST || (mailbox.email ? `mail.${mailbox.email.split('@')[1]}` : undefined);
    else host = process.env.DEFAULT_SMTP_HOST || (mailbox.email ? `mail.${mailbox.email.split('@')[1]}` : 'localhost');
  }

  if (!port) {
    if (provider === 'gmail') port = Number(process.env.GMAIL_SMTP_PORT || 465);
    else if (provider === 'microsoft') port = Number(process.env.MICROSOFT_SMTP_PORT || 587);
    else port = Number(process.env.DEFAULT_SMTP_PORT || 465);
  }

  if (secure === undefined) {
    if (provider === 'gmail') secure = process.env.GMAIL_SMTP_SECURE ? process.env.GMAIL_SMTP_SECURE === 'true' : true; // 465
    else if (provider === 'microsoft') secure = process.env.MICROSOFT_SMTP_SECURE ? process.env.MICROSOFT_SMTP_SECURE === 'true' : false; // 587 + STARTTLS
    else secure = process.env.DEFAULT_SMTP_SECURE ? process.env.DEFAULT_SMTP_SECURE === 'true' : true;
  }

  // Decide auth method
  if (!smtpAuth) {
    smtpAuth = (provider === 'gmail' || provider === 'microsoft') ? 'oauth2' : 'password';
  }

  // Build nodemailer auth object
  let auth;
  if (smtpAuth === 'oauth2') {
    if (provider === 'gmail') {
      const accessToken = await getAccessToken(String(mailbox._id));
      if (!accessToken) throw new Error('No access token available for Gmail mailbox');
      auth = { type: 'OAuth2', user: mailbox.email, accessToken };
    } else if (provider === 'microsoft') {
      const accessToken = await getMicrosoftAccessToken(String(mailbox._id));
      if (!accessToken) throw new Error('No access token available for Microsoft mailbox');
      auth = { type: 'OAuth2', user: mailbox.email, accessToken };
    } else {
      throw new Error('OAuth2 requested but provider does not support it or is unknown');
    }
  } else {
    // password auth
    let pass = mailbox.smtpPassword || mailbox.password;
    if (pass && hasKey()) pass = decrypt(pass);
    if (!pass) throw new Error('No SMTP password available for mailbox');
    auth = { user: mailbox.email, pass };
  }

  return {
    host,
    port,
    secure,
    auth,
    // For Microsoft STARTTLS scenario, nodemailer will automatically upgrade when secure=false and port 587
    // Additional TLS options can be set via env vars if needed:
    tls: process.env.SMTP_TLS_REJECT_UNAUTHORIZED === 'false' ? { rejectUnauthorized: false } : undefined
  };
}

/**
 * Send mail for any supported provider.
 * @param {Object} mailbox - mailbox doc (must contain email and _id)
 * @param {Object} msg - nodemailer message object (from, to, subject, text/html, etc.)
 * @returns {Promise<{ messageId: string, response: string }>}
 */
async function sendMail(mailbox, msg) {
  const transportOpts = await buildTransportOptions(mailbox);

  const transporter = nodemailer.createTransport(transportOpts);

  // If using OAuth2 we may need to set authMethod explicitly for some transports:
  if (transportOpts.auth && transportOpts.auth.type === 'OAuth2') {
    transporter.options.auth = transportOpts.auth;
  }

  const info = await transporter.sendMail(msg);
  return { messageId: info.messageId, response: info.response };
}

module.exports = { sendMail };
