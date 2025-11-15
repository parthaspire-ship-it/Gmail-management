// models/Mailbox.js
const mongoose = require("mongoose");

const MailboxSchema = new mongoose.Schema(
  {
    email: { type: String, required: true, unique: true },
    provider: { type: String, default: "gmail" }, // 'gmail' | 'microsoft' | 'generic' (or 'custom')
    // OAuth tokens (encrypted base64 strings produced by src/lib/crypto.encrypt)
    refreshToken: { type: String },       // encrypted refresh token (optional)
    accessToken: { type: String },        // encrypted short-lived access token (optional)
    accessTokenExp: { type: Number },     // expiry (seconds since epoch) for access token

    // Generic IMAP/SMTP credentials (for non-OAuth connections)
    credentials: { type: String },        // encrypted JSON: { username, password } (optional)
    host: { type: String },               // IMAP host (for generic)
    port: { type: Number },               // IMAP port
    tls: { type: Boolean },               // IMAP tls boolean
    smtpHost: { type: String },           // SMTP host
    smtpPort: { type: Number },           // SMTP port
    smtpSecure: { type: Boolean },        // SMTP secure flag

    // Raw encrypted token bundle (optional) - useful for debugging/refresh logic
    raw: { type: String },

    // metadata
    meta: { type: mongoose.Schema.Types.Mixed },

    // track soft-revoked or disconnected state if needed
    revoked: { type: Boolean, default: false }
  },
  { timestamps: true }
);

// Keep unique email index; if you want multiple records per same email + host change this index.
MailboxSchema.index({ email: 1 }, { unique: true });

module.exports = mongoose.model("Mailbox", MailboxSchema);
