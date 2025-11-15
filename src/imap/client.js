// // const { ImapFlow } = require("imapflow");
// // const { getAccessToken } = require("./googleAuth");

// // function toNum(v) { return typeof v === "bigint" ? Number(v) : Number(v || 0); }

// // async function getImapClient(mailbox) {
// //   const accessToken = await getAccessToken(mailbox._id.toString());
// //   const client = new ImapFlow({
// //     host: "imap.gmail.com",
// //     port: 993,
// //     secure: true,
// //     auth: { user: mailbox.email, accessToken }
// //   });
// //   await client.connect();
// //   return { client, toNum };
// // }

// // module.exports = { getImapClient, toNum };


// // lib/imapClient.js
// const { ImapFlow } = require('imapflow');
// const { getAccessToken } = require('./googleAuth');            // returns plaintext access token
// const { getMicrosoftAccessToken } = require('./microsoftAuth'); // returns plaintext access token
// const { decrypt, hasKey } = require('./crypto');

// function toNum(v) { return typeof v === 'bigint' ? Number(v) : Number(v || 0); }

// function detectProvider(mailbox) {
//   if (mailbox.provider) return String(mailbox.provider).toLowerCase();
//   const email = (mailbox.email || '').toLowerCase();
//   if (email.endsWith('@gmail.com') || email.endsWith('@googlemail.com')) return 'gmail';
//   if (
//     email.endsWith('@outlook.com') ||
//     email.endsWith('@hotmail.com') ||
//     email.endsWith('@live.com') ||
//     email.endsWith('@msn.com')
//   ) return 'microsoft';
//   return 'generic';
// }

// async function getImapClient(mailbox) {
//   if (!mailbox) throw new Error('mailbox required');
//   if (!mailbox.email) throw new Error('mailbox.email required');

//   const provider = detectProvider(mailbox);
//   let host = mailbox.imapHost;
//   let port = mailbox.imapPort ? Number(mailbox.imapPort) : 993;
//   let secure = mailbox.imapSecure === undefined ? true : Boolean(mailbox.imapSecure);
//   let imapAuth = mailbox.imapAuth; // optional override: 'oauth2' | 'password'

//   // default hosts if not overridden
//   if (!host) {
//     if (provider === 'gmail') host = process.env.GMAIL_IMAP_HOST || 'imap.gmail.com';
//     else if (provider === 'microsoft') host = process.env.MICROSOFT_IMAP_HOST || 'outlook.office365.com';
//     else {
//       // generic / cPanel guess
//       const domain = (mailbox.email || '').split('@')[1] || '';
//       host = process.env.DEFAULT_IMAP_HOST || (domain ? `mail.${domain}` : 'localhost');
//     }
//   }

//   // Decide auth: prefer explicit mailbox.imapAuth; otherwise for known providers use oauth2
//   if (!imapAuth) {
//     if (provider === 'gmail' || provider === 'microsoft') imapAuth = 'oauth2';
//     else imapAuth = 'password';
//   }

//   const imapConfig = { host, port, secure, auth: {} };

//   if (imapAuth === 'oauth2') {
//     // Gmail
//     if (provider === 'gmail') {
//       const accessToken = await getAccessToken(String(mailbox._id));
//       if (!accessToken) throw new Error('No access token for gmail mailbox');
//       imapConfig.auth = { user: mailbox.email, accessToken, method: 'XOAUTH2' };
//     } else if (provider === 'microsoft') {
//       const accessToken = await getMicrosoftAccessToken(String(mailbox._id));
//       if (!accessToken) throw new Error('No access token for microsoft mailbox');
//       imapConfig.auth = { user: mailbox.email, accessToken, method: 'XOAUTH2' };
//     } else {
//       throw new Error('oauth2 requested but provider not recognized for mailbox');
//     }
//   } else {
//     // password auth (decrypt if encrypted)
//     let pass = mailbox.password;
//     if (pass && hasKey()) pass = decrypt(pass);
//     if (!pass) throw new Error('No password available for mailbox (and oauth2 not selected)');
//     imapConfig.auth = { user: mailbox.email, pass };
//   }

//   const client = new ImapFlow(imapConfig);
//   try {
//     await client.connect();
//     return { client, toNum };
//   } catch (err) {
//     try { await client.logout(); } catch (_) {}
//     throw err;
//   }
// }

// module.exports = { getImapClient, toNum };


// lib/imapClient.js
const { ImapFlow } = require('imapflow');
const { getAccessToken } = require('./googleAuth');            // returns plaintext access token
const { getMicrosoftAccessToken } = require('./microsoftAuth'); // returns plaintext access token
const { decrypt, hasKey } = require('../lib/crypto');

function toNum(v) { return typeof v === 'bigint' ? Number(v) : Number(v || 0); }

function normalizeProviderName(name) {
  if (!name) return '';
  return String(name).toLowerCase().trim();
}

function detectProvider(mailbox) {
  if (mailbox.provider) {
    const p = normalizeProviderName(mailbox.provider);
    if (p) {
      // map common variants
      if (['gmail', 'google'].includes(p)) return 'gmail';
      if (['microsoft', 'outlook', 'office365', 'o365'].includes(p)) return 'microsoft';
      if (['hostinger', 'hostinagar', 'hostingar', 'gostinagar'].includes(p)) return 'hostinagar';
      if (['cpanel', 'generic', 'self-hosted'].includes(p)) return 'generic';
      return p; // return raw otherwise
    }
  }

  const email = (mailbox.email || '').toLowerCase();
  if (email.endsWith('@gmail.com') || email.endsWith('@googlemail.com')) return 'gmail';
  if (
    email.endsWith('@outlook.com') ||
    email.endsWith('@hotmail.com') ||
    email.endsWith('@live.com') ||
    email.endsWith('@msn.com')
  ) return 'microsoft';
  // hostinger/hostinagar heuristics: if domain contains hostinger clue
  if (email.includes('hostinger') || email.includes('hostinagar') || email.includes('hostingar')) return 'hostinagar';

  // default to generic/cpanel
  return 'generic';
}

async function getImapClient(mailbox) {
  if (!mailbox) throw new Error('mailbox required');
  if (!mailbox.email) throw new Error('mailbox.email required');

  const provider = detectProvider(mailbox);
  let host = mailbox.imapHost;
  let port = mailbox.imapPort ? Number(mailbox.imapPort) : 993;
  let secure = mailbox.imapSecure === undefined ? true : Boolean(mailbox.imapSecure);
  let imapAuth = mailbox.imapAuth; // optional override: 'oauth2' | 'password'

  // default hosts if not overridden
  if (!host) {
    if (provider === 'gmail') {
      host = process.env.GMAIL_IMAP_HOST || 'imap.gmail.com';
    } else if (provider === 'microsoft') {
      host = process.env.MICROSOFT_IMAP_HOST || 'outlook.office365.com';
    } else if (provider === 'hostinagar') {
      // Prefer explicit env for hostinagar/hostinger deployments, otherwise guess mail.<domain>
      host = process.env.HOSTINGAR_IMAP_HOST ||
             process.env.HOSTINGER_IMAP_HOST ||
             (mailbox.email ? `mail.${mailbox.email.split('@')[1]}` : undefined) ||
             process.env.DEFAULT_IMAP_HOST ||
             'localhost';
    } else {
      // generic / cPanel guess: mail.<domain> or DEFAULT_IMAP_HOST
      const domain = (mailbox.email || '').split('@')[1] || '';
      host = process.env.DEFAULT_IMAP_HOST || (domain ? `mail.${domain}` : 'localhost');
    }
  }

  // Decide auth: prefer explicit mailbox.imapAuth; otherwise for known providers use oauth2
  if (!imapAuth) {
    if (provider === 'gmail' || provider === 'microsoft') imapAuth = 'oauth2';
    else imapAuth = 'password';
  }

  const imapConfig = { host, port, secure, auth: {} };

  if (imapAuth === 'oauth2') {
    if (provider === 'gmail') {
      const accessToken = await getAccessToken(String(mailbox._id));
      if (!accessToken) throw new Error('No access token for gmail mailbox');
      imapConfig.auth = { user: mailbox.email, accessToken, method: 'XOAUTH2' };
    } else if (provider === 'microsoft') {
      const accessToken = await getMicrosoftAccessToken(String(mailbox._id));
      if (!accessToken) throw new Error('No access token for microsoft mailbox');
      imapConfig.auth = { user: mailbox.email, accessToken, method: 'XOAUTH2' };
    } else {
      throw new Error('oauth2 requested but provider not recognized for mailbox');
    }
  } else {
    // password auth (decrypt if encrypted)
    let pass = mailbox.password;
    if (pass && hasKey()) pass = decrypt(pass);
    if (!pass) throw new Error('No password available for mailbox (and oauth2 not selected)');
    imapConfig.auth = { user: mailbox.email, pass };
  }

  const client = new ImapFlow(imapConfig);
  try {
    await client.connect();
    return { client, toNum };
  } catch (err) {
    try { await client.logout(); } catch (_) {}
    throw err;
  }
}

module.exports = { getImapClient, toNum };
