// routes/oauthMicrosoft.js
const express = require('express');
const fetch = require('node-fetch');
const { encrypt, decrypt, hasKey } = require('../lib/crypto');
const Mailbox = require('../models/Mailbox');

const router = express.Router();

const MS_AUTH_BASE = 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize';
const MS_TOKEN_URL = 'https://login.microsoftonline.com/common/oauth2/v2.0/token';

function makeAuthUrl(loginHint = '') {
  const scopes = [
    'offline_access',
    'openid',
    'profile',
    'https://outlook.office365.com/IMAP.AccessAsUser.All',
    'https://outlook.office365.com/SMTP.Send'
  ];

  const params = new URLSearchParams({
    client_id: process.env.MICROSOFT_CLIENT_ID || '',
    response_type: 'code',
    redirect_uri: process.env.MICROSOFT_REDIRECT_URI || `${process.env.BASE_URL || 'http://localhost:3000'}/oauth/microsoft/callback`,
    response_mode: 'query',
    scope: scopes.join(' ')
  });

  if (loginHint) params.set('login_hint', loginHint);
  return `${MS_AUTH_BASE}?${params.toString()}`;
}

// GET /oauth/microsoft?email=user@org.com
router.get('/', (req, res) => {
  const email = String(req.query.email || '');
  if (!email) return res.status(400).send('Provide ?email=you@company.com');

  const url = makeAuthUrl(email);
  res.cookie('pending_email', email, { httpOnly: true });
  return res.redirect(url);
});

// GET /oauth/microsoft/callback?code=...
router.get('/callback', async (req, res) => {
  try {
    const code = String(req.query.code || '');
    if (!code) return res.status(400).send('Missing code');

    const params = new URLSearchParams({
      client_id: process.env.MICROSOFT_CLIENT_ID || '',
      client_secret: process.env.MICROSOFT_CLIENT_SECRET || '',
      code,
      grant_type: 'authorization_code',
      redirect_uri: process.env.MICROSOFT_REDIRECT_URI || `${process.env.BASE_URL || 'http://localhost:3000'}/oauth/microsoft/callback`,
      scope: 'https://outlook.office365.com/IMAP.AccessAsUser.All https://outlook.office365.com/SMTP.Send offline_access'
    });

    const resp = await fetch(MS_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params.toString()
    });

    const data = await resp.json();
    if (!data || data.error) {
      console.error('Microsoft token exchange error:', data);
      return res.status(500).send(`Token exchange failed: ${data && data.error_description ? data.error_description : JSON.stringify(data)}`);
    }

    const refresh = data.refresh_token;
    const access = data.access_token;
    const expiresAt = data.expires_in ? Math.floor(Date.now() / 1000) + Number(data.expires_in) : undefined;

    if (!refresh) {
      return res.status(400).send('No refresh_token returned. Ensure correct scopes and consent.');
    }

    const email = (req.cookies && req.cookies.pending_email) || data.userPrincipalName || 'unknown@unknown';

    const update = {
      provider: 'microsoft',
      refreshToken: refresh ? encrypt(refresh) : undefined,
      accessToken: access ? encrypt(access) : undefined,
      accessTokenExp: expiresAt
    };

    const mailbox = await Mailbox.findOneAndUpdate(
      { email },
      { $set: Object.fromEntries(Object.entries(update).filter(([, v]) => v !== undefined)) },
      { upsert: true, new: true }
    );

    return res.send(`<h2>✅ Connected ${mailbox.email} (microsoft)</h2><p>Refresh token saved.</p>`);
  } catch (err) {
    console.error('oauth microsoft callback error', err);
    return res.status(500).send(String(err));
  }
});

module.exports = router;
