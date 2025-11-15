// lib/googleAuth.js
const { OAuth2Client } = require('google-auth-library');
const { encrypt, decrypt, hasKey } = require('../lib/crypto');
const Mailbox = require('../models/Mailbox');

const client = new OAuth2Client(
  process.env.GOOGLE_CLIENT_ID,
  process.env.GOOGLE_CLIENT_SECRET,
  process.env.GOOGLE_REDIRECT_URI
);

async function getAccessToken(mailboxId) {
  const mb = await Mailbox.findById(mailboxId);
  if (!mb) throw new Error('Mailbox not found');

  const now = Math.floor(Date.now() / 1000);

  // If we have a cached access token and it's still valid, return it (decrypt if needed)
  if (mb.accessToken && mb.accessTokenExp && mb.accessTokenExp - 60 > now) {
    return hasKey() ? decrypt(mb.accessToken) : mb.accessToken;
  }

  // Ensure we have a refresh token
  if (!mb.refreshToken) throw new Error('No refresh token stored for mailbox');

  const refreshToken = hasKey() ? decrypt(mb.refreshToken) : mb.refreshToken;

  // Use OAuth2 client to get a fresh access token
  // google-auth-library may return `{ credentials }` or `{ tokens }` depending on version;
  // try to handle both shapes.
  let res;
  try {
    res = await client.refreshToken(refreshToken);
  } catch (err) {
    throw new Error(`Failed to refresh token: ${err.message}`);
  }

  // Normalize tokens object
  const tokens = res.tokens || res.credentials || res;

  const accessToken = tokens.access_token;
  const expiryDateMillis = tokens.expiry_date; // milliseconds since epoch
  const expiry = expiryDateMillis ? Math.floor(expiryDateMillis / 1000) : undefined;

  if (!accessToken) {
    throw new Error('No access_token returned from Google');
  }

  // Save encrypted access token and expiry into mailbox
  mb.accessToken = hasKey() ? encrypt(accessToken) : accessToken;
  if (expiry) mb.accessTokenExp = expiry;
  await mb.save();

  // Return plaintext access token
  return accessToken;
}

module.exports = { getAccessToken };
