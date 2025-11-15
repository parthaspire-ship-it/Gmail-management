// lib/microsoftAuth.js
const https = require('https');
const querystring = require('querystring');
const { encrypt, decrypt, hasKey } = require('../lib/crypto');
const Mailbox = require('../models/Mailbox');

const TENANT = process.env.MICROSOFT_TENANT_ID || 'common';
const TOKEN_ENDPOINT = `https://login.microsoftonline.com/${TENANT}/oauth2/v2.0/token`;

function postForm(url, form) {
  const body = querystring.stringify(form);
  const urlObj = new URL(url);

  const options = {
    hostname: urlObj.hostname,
    path: urlObj.pathname + (urlObj.search || ''),
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      'Content-Length': Buffer.byteLength(body)
    }
  };

  return new Promise((resolve, reject) => {
    const req = https.request(options, (res) => {
      let data = '';
      res.setEncoding('utf8');
      res.on('data', chunk => (data += chunk));
      res.on('end', () => {
        try {
          const parsed = JSON.parse(data);
          if (res.statusCode && res.statusCode >= 400) {
            const msg = parsed.error_description || parsed.error || JSON.stringify(parsed);
            return reject(new Error(`Token endpoint error (${res.statusCode}): ${msg}`));
          }
          resolve(parsed);
        } catch (err) {
          reject(new Error(`Invalid JSON response from token endpoint: ${err.message}`));
        }
      });
    });

    req.on('error', (err) => reject(err));
    req.write(body);
    req.end();
  });
}

/**
 * Get a valid Microsoft access token for a mailbox (refreshing if needed).
 * @param {String} mailboxId - MongoDB _id of Mailbox
 * @returns {Promise<string>} plaintext access token
 */
async function getMicrosoftAccessToken(mailboxId) {
  const mb = await Mailbox.findById(mailboxId);
  if (!mb) throw new Error('Mailbox not found');

  const now = Math.floor(Date.now() / 1000);

  // If cached and valid, return (decrypt if needed)
  if (mb.accessToken && mb.accessTokenExp && mb.accessTokenExp - 60 > now) {
    return hasKey() ? decrypt(mb.accessToken) : mb.accessToken;
  }

  // Need a refresh token
  if (!mb.refreshToken) throw new Error('No refresh token stored for mailbox');

  const refreshToken = hasKey() ? decrypt(mb.refreshToken) : mb.refreshToken;

  // Build form for refresh_token grant
  const form = {
    client_id: process.env.MICROSOFT_CLIENT_ID,
    client_secret: process.env.MICROSOFT_CLIENT_SECRET,
    grant_type: 'refresh_token',
    refresh_token: refreshToken,
    scope: 'offline_access openid profile https://graph.microsoft.com/.default'
  };

  // Optionally include redirect_uri if your app requires it (not usually required for refresh)
  if (process.env.MICROSOFT_REDIRECT_URI) {
    form.redirect_uri = process.env.MICROSOFT_REDIRECT_URI;
  }

  let tokenResp;
  try {
    tokenResp = await postForm(TOKEN_ENDPOINT, form);
  } catch (err) {
    throw new Error(`Failed to refresh Microsoft token: ${err.message}`);
  }

  // tokenResp typical fields: access_token, expires_in (seconds), refresh_token (may be rotated), id_token, scope, token_type
  const accessToken = tokenResp.access_token;
  const expiresIn = tokenResp.expires_in; // seconds
  const newRefreshToken = tokenResp.refresh_token;

  if (!accessToken) {
    throw new Error('No access_token returned from Microsoft token endpoint');
  }

  // Calculate expiry (seconds since epoch)
  const expiry = expiresIn ? now + Number(expiresIn) : undefined;

  // Persist into mailbox (encrypt when hasKey)
  mb.accessToken = hasKey() ? encrypt(accessToken) : accessToken;
  if (expiry) mb.accessTokenExp = expiry;

  // If server returned a new refresh token, rotate and save it
  if (newRefreshToken) {
    mb.refreshToken = hasKey() ? encrypt(newRefreshToken) : newRefreshToken;
  }

  await mb.save();

  return accessToken;
}

module.exports = { getMicrosoftAccessToken };
