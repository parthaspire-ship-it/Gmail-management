/*
Unified IMAP/SMTP Connect API
- Single-file Node + Express example that supports:
  1) Gmail (Google OAuth2 - Authorization Code)
  2) Microsoft/Outlook (MS OAuth2 - Authorization Code)
  3) Generic IMAP/SMTP using stored username/password or app-password

Features:
- Start/connect flows for providers
- OAuth callbacks that store encrypted refresh tokens
- Server-side refresh to produce short-lived access tokens for IMAP/SMTP (XOAUTH2)
- Endpoints to test IMAP/SMTP, list connections, revoke/delete
- File-based encrypted storage for demo (swap for DB in production)

ENV (create .env):
PORT=3000
BASE_URL=http://localhost:3000
SESSION_SECRET=some_secret
STORAGE_FILE=./connections.json
ENC_KEY=64_hex_chars_or_32_byte_hex (hex, 32 bytes -> 64 hex chars)
GOOGLE_CLIENT_ID=...
GOOGLE_CLIENT_SECRET=...
GOOGLE_REDIRECT_URI=http://localhost:3000/connect/google/callback
MICROSOFT_CLIENT_ID=...
MICROSOFT_CLIENT_SECRET=...
MICROSOFT_REDIRECT_URI=http://localhost:3000/connect/microsoft/callback

INSTALL
npm i express body-parser cookie-parser express-session imapflow nodemailer google-auth-library node-fetch uuid fs-extra

RUN
node unified-imap-api.js

PRODUCTION NOTES
- Use a real DB (Postgres, MongoDB). Do not use file storage.
- Keep ENC_KEY in a secrets manager and rotate regularly.
- Serve over HTTPS, validate redirect URIs, implement CORS and authentication for API endpoints.

*/

const express = require('express');
const bodyParser = require('body-parser');
const session = require('express-session');
const cookieParser = require('cookie-parser');
const { OAuth2Client } = require('google-auth-library');
const fetch = require('node-fetch');
const { ImapFlow } = require('imapflow');
const nodemailer = require('nodemailer');
const fs = require('fs-extra');
const crypto = require('crypto');
const { v4: uuidv4 } = require('uuid');
require('dotenv').config();

// --- Basic config ---
const PORT = process.env.PORT || 3000;
const BASE_URL = process.env.BASE_URL || `http://localhost:${PORT}`;
const STORAGE_FILE = process.env.STORAGE_FILE || './connections.json';
const ENC_KEY_HEX = process.env.ENC_KEY || crypto.randomBytes(32).toString('hex');
const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID || '';
const GOOGLE_CLIENT_SECRET = process.env.GOOGLE_CLIENT_SECRET || '';
const GOOGLE_REDIRECT_URI = process.env.GOOGLE_REDIRECT_URI || `${BASE_URL}/connect/google/callback`;
const MICROSOFT_CLIENT_ID = process.env.MICROSOFT_CLIENT_ID || '';
const MICROSOFT_CLIENT_SECRET = process.env.MICROSOFT_CLIENT_SECRET || '';
const MICROSOFT_REDIRECT_URI = process.env.MICROSOFT_REDIRECT_URI || `${BASE_URL}/connect/microsoft/callback`;

if (ENC_KEY_HEX.length !== 64) {
  console.warn('ENC_KEY should be 32 bytes (64 hex chars). Generating temporary key for demo. Replace with a secure key.');
}
const ENC_KEY = Buffer.from(ENC_KEY_HEX, 'hex');

// --- Helpers: encrypt/decrypt ---
function encrypt(text) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', ENC_KEY, iv);
  const encrypted = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, encrypted]).toString('base64');
}

function decrypt(b64) {
  const raw = Buffer.from(b64, 'base64');
  const iv = raw.slice(0, 12);
  const tag = raw.slice(12, 28);
  const encrypted = raw.slice(28);
  const decipher = crypto.createDecipheriv('aes-256-gcm', ENC_KEY, iv);
  decipher.setAuthTag(tag);
  const out = Buffer.concat([decipher.update(encrypted), decipher.final()]);
  return out.toString('utf8');
}

async function readStorage() {
  try {
    const exists = await fs.pathExists(STORAGE_FILE);
    if (!exists) return [];
    const raw = await fs.readFile(STORAGE_FILE, 'utf8');
    return JSON.parse(raw || '[]');
  } catch (e) {
    console.error('readStorage error', e);
    return [];
  }
}
async function writeStorage(data) { await fs.outputFile(STORAGE_FILE, JSON.stringify(data, null, 2)); }

// --- Provider helpers ---
function getGoogleClient() {
  return new OAuth2Client(GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REDIRECT_URI);
}

function googleAuthUrl(state, loginHint) {
  const client = getGoogleClient();
  return client.generateAuthUrl({
    access_type: 'offline',
    prompt: 'consent',
    scope: ['https://mail.google.com/'],
    state,
    login_hint: loginHint
  });
}

async function googleExchangeCode(code) {
  const client = getGoogleClient();
  const { tokens } = await client.getToken(code);
  return tokens; // contains access_token, refresh_token, expiry_date
}

async function googleRefresh(refreshToken) {
  const client = getGoogleClient();
  client.setCredentials({ refresh_token: refreshToken });
  const r = await client.getAccessToken(); // returns { token, res }
  // client.credentials will be updated with latest tokens if available
  return client.credentials; // may include access_token and expiry_date
}

// Microsoft: manual OAuth flow for IMAP/SMTP (Exchange resource)
function microsoftAuthUrl(state, loginHint) {
  // We request Exchange-specific scopes so tokens work for IMAP/SMTP
  const scopes = [
    'offline_access',
    'openid',
    'profile',
    'https://outlook.office365.com/IMAP.AccessAsUser.All',
    'https://outlook.office365.com/SMTP.Send'
  ];
  const params = new URLSearchParams({
    client_id: MICROSOFT_CLIENT_ID,
    response_type: 'code',
    redirect_uri: MICROSOFT_REDIRECT_URI,
    response_mode: 'query',
    scope: scopes.join(' '),
    state
  });
  return `https://login.microsoftonline.com/common/oauth2/v2.0/authorize?${params.toString()}`;
}

async function microsoftExchangeCode(code) {
  const params = new URLSearchParams({
    client_id: MICROSOFT_CLIENT_ID,
    client_secret: MICROSOFT_CLIENT_SECRET,
    code,
    grant_type: 'authorization_code',
    redirect_uri: MICROSOFT_REDIRECT_URI,
    scope: 'https://outlook.office365.com/IMAP.AccessAsUser.All https://outlook.office365.com/SMTP.Send offline_access'
  });
  const resp = await fetch('https://login.microsoftonline.com/common/oauth2/v2.0/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: params.toString()
  });
  const data = await resp.json();
  return data; // contains access_token, refresh_token, expires_in
}

async function microsoftRefresh(refreshToken) {
  const params = new URLSearchParams({
    client_id: MICROSOFT_CLIENT_ID,
    client_secret: MICROSOFT_CLIENT_SECRET,
    refresh_token: refreshToken,
    grant_type: 'refresh_token',
    scope: 'https://outlook.office365.com/IMAP.AccessAsUser.All https://outlook.office365.com/SMTP.Send offline_access'
  });
  const resp = await fetch('https://login.microsoftonline.com/common/oauth2/v2.0/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: params.toString()
  });
  const data = await resp.json();
  return data;
}

// --- XOAUTH2 builder ---
function buildXOAuth2(userEmail, accessToken) {
  const authStr = `user=${userEmail}auth=Bearer ${accessToken}`;
  return Buffer.from(authStr).toString('base64');
}

// --- Credentials manager ---
// Stores entries like: { id, provider, email, host, smtpHost, meta, encrypted, createdAt }
async function saveConnection(entry) {
  const arr = await readStorage();
  arr.push(entry);
  await writeStorage(arr);
  return entry;
}

async function updateConnection(id, patch) {
  const arr = await readStorage();
  const idx = arr.findIndex(x => x.id === id);
  if (idx === -1) throw new Error('not found');
  arr[idx] = { ...arr[idx], ...patch };
  await writeStorage(arr);
  return arr[idx];
}

async function getConnection(id) {
  const arr = await readStorage();
  return arr.find(x => x.id === id) || null;
}

async function listConnections() { return await readStorage(); }

// returns an object describing how to connect (for IMAP/SMTP)
async function getCredentialsForConnection(id) {
  const conn = await getConnection(id);
  if (!conn) throw new Error('connection not found');
  if (conn.provider === 'gmail') {
    const tokens = JSON.parse(decrypt(conn.encrypted));
    // if access token is present and not expired, return it; otherwise refresh
    const now = Date.now();
    if (tokens.access_token && tokens.expiry_date && tokens.expiry_date > now + 30000) {
      return { provider: 'gmail', email: conn.email, accessToken: tokens.access_token };
    }
    // refresh
    if (!tokens.refresh_token) throw new Error('no refresh token, re-authorize');
    const client = getGoogleClient();
    client.setCredentials({ refresh_token: tokens.refresh_token });
    const refreshed = await client.getAccessToken();
    // getAccessToken may return a string or object; fetch full credentials from client
    const newCreds = client.credentials;
    // merge into stored tokens and save
    const merged = { ...tokens, ...newCreds };
    conn.encrypted = encrypt(JSON.stringify(merged));
    await updateConnection(conn.id, { encrypted: conn.encrypted });
    return { provider: 'gmail', email: conn.email, accessToken: merged.access_token };
  }

  if (conn.provider === 'microsoft') {
    const tokens = JSON.parse(decrypt(conn.encrypted));
    const nowSec = Math.floor(Date.now() / 1000);
    if (tokens.access_token && tokens.expires_at && tokens.expires_at > nowSec + 30) {
      return { provider: 'microsoft', email: conn.email, accessToken: tokens.access_token };
    }
    if (!tokens.refresh_token) throw new Error('no refresh token, re-authorize');
    const refreshed = await microsoftRefresh(tokens.refresh_token);
    if (refreshed.error) throw new Error(JSON.stringify(refreshed));
    // compute expires_at
    refreshed.expires_at = Math.floor(Date.now() / 1000) + Number(refreshed.expires_in || 3600);
    const merged = { ...tokens, ...refreshed };
    conn.encrypted = encrypt(JSON.stringify(merged));
    await updateConnection(conn.id, { encrypted: conn.encrypted });
    return { provider: 'microsoft', email: conn.email, accessToken: merged.access_token };
  }

  if (conn.provider === 'generic') {
    const creds = JSON.parse(decrypt(conn.encrypted));
    return { provider: 'generic', email: conn.email || creds.username, username: creds.username, password: creds.password, host: conn.host, smtpHost: conn.smtpHost };
  }

  throw new Error('unsupported provider');
}

// --- IMAP/SMTP helpers ---
async function testImap(connection) {
  if (connection.provider === 'generic') {
    const cfg = { host: connection.host, port: connection.port || 993, secure: !!connection.tls };
    const client = new ImapFlow({ host: cfg.host, port: cfg.port, secure: cfg.secure, auth: { user: connection.username, pass: connection.password } });
    try { await client.connect(); await client.logout(); return { ok: true }; }
    catch(e){ return { ok: false, error: String(e) }; }
  }

  // OAuth providers: build XOAUTH2 with short-lived access token
  const { provider, email, accessToken } = await getCredentialsForConnection(connection.id);
  const imapHost = connection.host || (provider === 'gmail' ? 'imap.gmail.com' : 'outlook.office365.com');
  const client = new ImapFlow({ host: imapHost, port: 993, secure: true, auth: { user: email, accessToken } });
  try { await client.connect(); await client.logout(); return { ok: true }; }
  catch(e){ return { ok: false, error: String(e) }; }
}

async function sendSmtp(connection, msg) {
  if (connection.provider === 'generic') {
    const transporter = nodemailer.createTransport({ host: connection.smtpHost || connection.host, port: connection.smtpPort || 587, secure: !!connection.smtpSecure, auth: { user: connection.username, pass: connection.password } });
    const info = await transporter.sendMail(msg);
    return { ok: true, info };
  }
  const creds = await getCredentialsForConnection(connection.id);
  const smtpHost = connection.smtpHost || (creds.provider === 'gmail' ? 'smtp.gmail.com' : 'smtp.office365.com');
  const transporter = nodemailer.createTransport({ host: smtpHost, port: smtpHost.includes('gmail') ? 465 : 587, secure: smtpHost.includes('gmail'), auth: { type: 'OAuth2', user: creds.email, accessToken: creds.accessToken } });
  const info = await transporter.sendMail(msg);
  return { ok: true, info };
}

// --- Express app & routes ---
const app = express();
app.use(bodyParser.json());
app.use(cookieParser());
app.use(session({ secret: process.env.SESSION_SECRET || 'keyboard cat', resave: false, saveUninitialized: true }));

// Start Google connect: GET /connect/google?email=you@gmail.com
app.get('/connect/google', (req, res) => {
  const email = String(req.query.email || '');
  if (!email) return res.status(400).send('Provide ?email=you@gmail.com');
  const state = JSON.stringify({ tid: uuidv4(), provider: 'gmail' });
  res.cookie('pending_email', email, { httpOnly: true });
  return res.redirect(googleAuthUrl(state, email));
});

// Google callback
app.get('/oauth/google/callback', async (req, res) => {
  const code = String(req.query.code || '');
  if (!code) return res.status(400).send('Missing code');
  try {
    const tokens = await googleExchangeCode(code);
    if (!tokens.refresh_token) {
      return res.status(400).send('No refresh_token returned. Re-run with prompt=consent or revoke the app and try again.');
    }
    const email = (req.cookies && req.cookies.pending_email) || tokens.email || 'unknown@unknown';
    const id = uuidv4();
    const item = { id, provider: 'gmail', email, host: 'imap.gmail.com', smtpHost: 'smtp.gmail.com', encrypted: encrypt(JSON.stringify(tokens)), createdAt: new Date().toISOString() };
    await saveConnection(item);
    return res.send(`<h2>✅ Connected ${email} (gmail)</h2><p>Saved connection id: ${id}</p>`);
  } catch (e) {
    console.error(e);
    return res.status(500).send(String(e));
  }
});

// Start Microsoft connect
app.get('/connect/microsoft', (req, res) => {
  const email = String(req.query.email || '');
  const state = JSON.stringify({ tid: uuidv4(), provider: 'microsoft' });
  res.cookie('pending_email', email, { httpOnly: true });
  return res.redirect(microsoftAuthUrl(state, email));
});

// Microsoft callback
app.get('/connect/microsoft/callback', async (req, res) => {
  const code = String(req.query.code || '');
  if (!code) return res.status(400).send('Missing code');
  try {
    const tokens = await microsoftExchangeCode(code);
    if (!tokens.refresh_token) {
      return res.status(400).send('No refresh_token returned. Ensure consent and correct scopes.');
    }
    const email = (req.cookies && req.cookies.pending_email) || tokens.userPrincipalName || 'unknown@unknown';
    const id = uuidv4();
    // compute expires_at (seconds since epoch)
    tokens.expires_at = Math.floor(Date.now() / 1000) + Number(tokens.expires_in || 3600);
    const item = { id, provider: 'microsoft', email, host: 'outlook.office365.com', smtpHost: 'smtp.office365.com', encrypted: encrypt(JSON.stringify(tokens)), createdAt: new Date().toISOString() };
    await saveConnection(item);
    return res.send(`<h2>✅ Connected ${email} (microsoft)</h2><p>Saved connection id: ${id}</p>`);
  } catch (e) { console.error(e); return res.status(500).send(String(e)); }
});

// Generic: accept host/username/password (app-password) and store encrypted
app.post('/connect/generic', async (req, res) => {
  const { email, host, smtpHost, port, tls, username, password, smtpPort, smtpSecure } = req.body;
  if (!host || !username || !password) return res.status(400).json({ ok: false, error: 'host, username and password required' });
  // optional: test connection immediately
  const id = uuidv4();
  const item = { id, provider: 'generic', email: email || username, host, port, tls: !!tls, smtpHost: smtpHost || host, smtpPort: smtpPort || 587, smtpSecure: !!smtpSecure, encrypted: encrypt(JSON.stringify({ username, password })), createdAt: new Date().toISOString() };
  await saveConnection(item);
  return res.json({ ok: true, id });
});

// list connections (no secrets)
app.get('/connections', async (req, res) => {
  const arr = await listConnections();
  const safe = arr.map(c => ({ id: c.id, provider: c.provider, email: c.email, host: c.host || null, createdAt: c.createdAt }));
  res.json(safe);
});

// test connection by id
app.post('/connections/:id/test', async (req, res) => {
  const id = req.params.id;
  try {
    const conn = await getConnection(id);
    if (!conn) return res.status(404).json({ ok: false, error: 'not found' });
    const creds = conn.provider === 'generic' ? { id: conn.id, provider: 'generic', username: JSON.parse(decrypt(conn.encrypted)).username, password: JSON.parse(decrypt(conn.encrypted)).password, host: conn.host, port: conn.port, tls: conn.tls } : { id: conn.id, provider: conn.provider, email: conn.email, host: conn.host };
    const result = await testImap(creds);
    return res.json(result);
  } catch (e) { return res.status(500).json({ ok: false, error: String(e) }); }
});

// send test email via SMTP
app.post('/connections/:id/send', async (req, res) => {
  const id = req.params.id; const body = req.body;
  try {
    const conn = await getConnection(id);
    if (!conn) return res.status(404).json({ ok: false, error: 'not found' });
    const connectionForSending = conn.provider === 'generic' ? ({ id: conn.id, provider: 'generic', username: JSON.parse(decrypt(conn.encrypted)).username, password: JSON.parse(decrypt(conn.encrypted)).password, smtpHost: conn.smtpHost, smtpPort: conn.smtpPort, smtpSecure: conn.smtpSecure }) : conn;
    const msg = { from: body.from || conn.email, to: body.to || conn.email, subject: body.subject || 'Test', text: body.text || 'Test message' };
    const result = await sendSmtp(connectionForSending, msg);
    return res.json(result);
  } catch (e) { console.error(e); return res.status(500).json({ ok: false, error: String(e) }); }
});

// delete connection
app.delete('/connections/:id', async (req, res) => {
  const id = req.params.id;
  const arr = await readStorage();
  const before = arr.length;
  const after = arr.filter(x => x.id !== id);
  await writeStorage(after);
  return res.json({ ok: true, removed: before - after.length });
});

app.listen(PORT, () => console.log(`Unified IMAP/SMTP Connect API running on ${BASE_URL}`));
